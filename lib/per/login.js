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

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { username } = req.body;

  if (!username) {
    return res.status(400).json({ error: 'Username is required' });
  }

  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);

  try {
    // Quét xóa user hết hạn trước (user hết hạn đăng nhập vào sẽ bị xóa + ghi log)
    await purgeExpiredUsers(supabase);

    // Chỉ cho phép đăng nhập nếu username đã được admin tạo sẵn trong database
    // (SQL chưa chạy thì lấy như cũ, coi như không có hẹn giờ)
    let userRes = await supabase
      .from('per_users')
      .select('id, username, is_admin, imap_email, created_at, expires_at')
      .eq('username', username)
      .single();
    if (userRes.error && (userRes.error.message || '').includes('expires_at')) {
      userRes = await supabase
        .from('per_users')
        .select('id, username, is_admin, imap_email, created_at')
        .eq('username', username)
        .single();
    }
    let { data: user, error } = userRes;

    // Admin (dinhtom) chưa có tài khoản Per riêng thì tự tạo:
    // nếu username tồn tại trong bảng users với is_admin=true thì upsert
    // sang per_users làm admin, để admin không cần tài khoản Per riêng.
    if ((error || !user) && username) {
      try {
        const { data: netAdmin } = await supabase
          .from('users')
          .select('id, username, is_admin')
          .eq('username', username)
          .eq('is_admin', true)
          .single();
        if (netAdmin) {
          const { data: upserted } = await supabase
            .from('per_users')
            .upsert({ username: netAdmin.username, is_admin: true }, { onConflict: 'username' })
            .select('id, username, is_admin, imap_email, created_at, expires_at')
            .single();
          if (upserted) {
            user = upserted;
            error = null;
          }
        }
      } catch (_) { /* bỏ qua, trả 401 như cũ */ }
    }

    if (error || !user) {
      // Không tìm thấy user — trả về lỗi, không tự tạo mới
      return res.status(401).json({ error: 'Tài khoản không tồn tại. Liên hệ admin để được cấp quyền truy cập.' });
    }

    // Chặn user đã quá hạn (phòng trường hợp quét xóa chưa kịp chạy)
    if (user.expires_at && new Date(user.expires_at).getTime() <= Date.now()) {
      await purgeExpiredUsers(supabase);
      return res.status(401).json({ error: 'Tài khoản đã hết hạn. Liên hệ admin để được cấp lại quyền truy cập.' });
    }

    res.status(200).json({
      id: user.id,
      username: user.username,
      isAdmin: user.is_admin || false,
      createdAt: user.created_at,
      expiresAt: user.expires_at || null,
      hasImapConfigured: !!user.imap_email
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: error.message || 'Internal server error' });
  }
}
