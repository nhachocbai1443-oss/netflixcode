import { createClient } from '@supabase/supabase-js';

function corsHeaders(res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST,DELETE,PATCH');
  res.setHeader('Access-Control-Allow-Headers', 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version');
}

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
  corsHeaders(res);
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }

  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);

  // GET /api/admin-users — lấy danh sách tất cả users (quét xóa user hết hạn trước)
  if (req.method === 'GET') {
    try {
      await purgeExpiredUsers(supabase);
      // Nếu SQL chưa chạy (chưa có cột expires_at) thì lấy danh sách như cũ
      let { data: users, error } = await supabase
        .from('per_users')
        .select('id, username, is_admin, imap_email, created_at, expires_at')
        .order('created_at', { ascending: true });
      if (error && (error.message || '').includes('expires_at')) {
        ({ data: users, error } = await supabase
          .from('per_users')
          .select('id, username, is_admin, imap_email, created_at')
          .order('created_at', { ascending: true }));
      }
      if (error) throw error;
      const result = (users || []).map(u => ({
        id: u.id,
        username: u.username,
        isAdmin: u.is_admin || false,
        createdAt: u.created_at,
        expiresAt: u.expires_at || null,
        hasImapConfigured: !!u.imap_email,
      }));
      return res.status(200).json(result);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  // POST /api/admin-users — tạo user mới (kèm hẹn giờ hết hạn, null = vĩnh viễn)
  if (req.method === 'POST') {
    const { username, expiresAt } = req.body || {};
    if (!username) return res.status(400).json({ error: 'Username is required' });
    let expiresAtISO = null;
    if (expiresAt) {
      const t = new Date(expiresAt).getTime();
      if (Number.isNaN(t)) return res.status(400).json({ error: 'Thời gian hết hạn không hợp lệ' });
      if (t <= Date.now()) return res.status(400).json({ error: 'Thời gian hết hạn phải ở tương lai' });
      expiresAtISO = new Date(t).toISOString();
    }
    try {
      // Kiểm tra trùng username
      const { data: existing } = await supabase
        .from('per_users')
        .select('id')
        .eq('username', username)
        .single();
      if (existing) return res.status(400).json({ error: 'Username đã tồn tại' });

      let { data: newUser, error } = await supabase
        .from('per_users')
        .insert({ username, is_admin: false, expires_at: expiresAtISO })
        .select('id, username, is_admin, imap_email, created_at, expires_at')
        .single();
      // SQL chưa chạy: chỉ tạo được user vĩnh viễn (không hẹn giờ)
      if (error && (error.message || '').includes('expires_at') && !expiresAtISO) {
        ({ data: newUser, error } = await supabase
          .from('per_users')
          .insert({ username, is_admin: false })
          .select('id, username, is_admin, imap_email, created_at')
          .single());
      }
      if (error) throw error;
      return res.status(200).json({
        id: newUser.id,
        username: newUser.username,
        isAdmin: newUser.is_admin || false,
        createdAt: newUser.created_at,
        expiresAt: newUser.expires_at || null,
        hasImapConfigured: !!newUser.imap_email,
      });
    } catch (err) {
      if ((err.message || '').includes('expires_at')) {
        return res.status(400).json({ error: 'Chưa chạy file SQL hẹn giờ trong Supabase nên chưa đặt được thời gian hết hạn.' });
      }
      return res.status(500).json({ error: err.message });
    }
  }

  // PATCH /api/admin-users?userId=xxx — sửa thời hạn (null = vĩnh viễn)
  if (req.method === 'PATCH') {
    const { userId } = req.query;
    const { expiresAt } = req.body || {};
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    let expiresAtISO = null;
    if (expiresAt) {
      const t = new Date(expiresAt).getTime();
      if (Number.isNaN(t)) return res.status(400).json({ error: 'Thời gian hết hạn không hợp lệ' });
      if (t <= Date.now()) return res.status(400).json({ error: 'Thời gian hết hạn phải ở tương lai' });
      expiresAtISO = new Date(t).toISOString();
    }
    try {
      const { data: target, error: targetErr } = await supabase
        .from('per_users')
        .select('id, is_admin')
        .eq('id', userId)
        .single();
      if (targetErr || !target) return res.status(404).json({ error: 'User không tồn tại' });
      if (target.is_admin) return res.status(400).json({ error: 'Không đặt hẹn giờ cho admin' });
      const { data: updated, error } = await supabase
        .from('per_users')
        .update({ expires_at: expiresAtISO })
        .eq('id', userId)
        .select('id, username, is_admin, imap_email, created_at, expires_at')
        .single();
      if (error) throw error;
      return res.status(200).json({
        id: updated.id,
        username: updated.username,
        isAdmin: updated.is_admin || false,
        createdAt: updated.created_at,
        expiresAt: updated.expires_at || null,
        hasImapConfigured: !!updated.imap_email,
      });
    } catch (err) {
      if ((err.message || '').includes('expires_at')) {
        return res.status(400).json({ error: 'Chưa chạy file SQL hẹn giờ trong Supabase nên chưa sửa được thời hạn.' });
      }
      return res.status(500).json({ error: err.message });
    }
  }

  // DELETE /api/admin-users?userId=xxx — xóa user (ghi log lý do "xóa tay")
  if (req.method === 'DELETE') {
    const { userId } = req.query;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    try {
      const { data: target } = await supabase
        .from('per_users')
        .select('username, expires_at')
        .eq('id', userId)
        .single();
      const { error } = await supabase.from('per_users').delete().eq('id', userId);
      if (error) throw error;
      if (target) await logDeletedUser(supabase, target.username, target.expires_at, 'xóa tay');
      return res.status(200).json({ success: true });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
