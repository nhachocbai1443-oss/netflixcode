import { createClient } from '@supabase/supabase-js';

function corsHeaders(res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST,DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version');
}

// GET /api/deleted-users — lấy danh sách user đã xóa (hết hạn tự động / xóa tay),
// mới nhất lên đầu. Chỉ trả username + các mốc thời gian, không có secret.
export default async function handler(req, res) {
  corsHeaders(res);
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);

  try {
    const { data, error } = await supabase
      .from('per_deleted_users')
      .select('id, username, expires_at, deleted_at, reason')
      .order('deleted_at', { ascending: false });
    if (error) throw error;
    return res.status(200).json((data || []).map(d => ({
      id: d.id,
      username: d.username,
      expiresAt: d.expires_at || null,
      deletedAt: d.deleted_at,
      reason: d.reason,
    })));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
