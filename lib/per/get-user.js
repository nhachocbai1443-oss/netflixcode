import { createClient } from '@supabase/supabase-js';

// Ghi 1 dòng vào bảng per_deleted_users (chỉ username + các mốc thời gian,
// không lưu mật khẩu hay secret). Best-effort: lỗi thì bỏ qua.
async function logDeletedUser(supabase, username, expiresAt, reason) {
  try {
    await supabase.from('per_deleted_users').insert({
      username,
      expires_at: expiresAt || null,
      reason,
    });
  } catch (_) { /* bảng chưa có (SQL chưa chạy) thì bỏ qua */ }
}

// Xóa những user thường đã quá hạn (không bao giờ xóa admin),
// ghi log vào deleted_users. Bọc try/catch để nếu SQL chưa chạy
// (chưa có cột expires_at / bảng per_deleted_users) thì API vẫn chạy như cũ.
async function purgeExpiredUsers(supabase) {
  try {
    const now = new Date().toISOString();
    const { data: expired, error } = await supabase
      .from('per_users')
      .select('id, username, expires_at')
      .not('expires_at', 'is', null)
      .lt('expires_at', now)
      .eq('is_admin', false);
    if (error || !expired || expired.length === 0) return;
    const ids = expired.map((u) => u.id);
    for (const u of expired) {
      await logDeletedUser(supabase, u.username, u.expires_at, 'hết hạn');
    }
    await supabase.from('per_users').delete().in('id', ids);
  } catch (_) { /* SQL chưa chạy: bỏ qua */ }
}

export default async function handler(req, res) {
  // CORS headers
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader('Access-Control-Allow-Headers', 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  const { userId } = req.query;

  if (!userId) {
    return res.status(400).json({ error: 'userId is required' });
  }

  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);

  try {
    // Quét xóa user hết hạn trước (giống per-login)
    await purgeExpiredUsers(supabase);

    // SQL chưa chạy thì lấy như cũ (không có cột expires_at)
    let { data: user, error } = await supabase
      .from('per_users')
      .select('id, username, imap_email, imap_host, imap_port, created_at, updated_at, expires_at')
      .eq('id', userId)
      .single();
    if (error && (error.message || '').includes('expires_at')) {
      ({ data: user, error } = await supabase
        .from('per_users')
        .select('id, username, imap_email, imap_host, imap_port, created_at, updated_at')
        .eq('id', userId)
        .single());
    }

    if (error || !user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // User đã quá hạn: xóa + ghi log rồi báo không tồn tại
    // (dashboard thấy 404 sẽ tự đăng xuất về trang đăng nhập)
    if (user.expires_at && new Date(user.expires_at).getTime() <= Date.now()) {
      await purgeExpiredUsers(supabase);
      return res.status(404).json({ error: 'User not found' });
    }

    res.status(200).json(user);
  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ error: error.message });
  }
}
