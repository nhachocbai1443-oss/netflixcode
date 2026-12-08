import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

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

  const { username, imap_email, imap_password, imap_host, imap_port } = req.body;

  if (!username || !imap_email || !imap_password || !imap_host) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);

  try {
    // Mã hóa mật khẩu IMAP
    const encrypt = (text) => {
      if (!text) return text;
      if (!process.env.ENCRYPTION_KEY) return text;
      // Dùng SHA-256 để chuẩn hóa key về đúng 32 bytes (AES-256 yêu cầu)
      const key = crypto.createHash('sha256').update(process.env.ENCRYPTION_KEY).digest();
      const iv = crypto.randomBytes(16);
      const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
      const encrypted = Buffer.concat([cipher.update(text), cipher.final()]);
      return iv.toString('hex') + ':' + encrypted.toString('hex');
    };

    const encryptedPassword = encrypt(imap_password);

    // Giải mã để kiểm tra lại sau khi lưu
    const decrypt = (text) => {
      if (!text) return text;
      if (!process.env.ENCRYPTION_KEY) return text;
      if (!text.includes(':')) return text;
      try {
        const key = crypto.createHash('sha256').update(process.env.ENCRYPTION_KEY).digest();
        const parts = text.split(':');
        const iv = Buffer.from(parts.shift(), 'hex');
        const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
        return Buffer.concat([decipher.update(Buffer.from(parts.join(':'), 'hex')), decipher.final()]).toString();
      } catch { return ''; }
    };

    // Kiểm tra xem user đã tồn tại chưa
    const { data: existingUser } = await supabase
      .from('per_users')
      .select('id, expires_at')
      .eq('username', username)
      .single();

    // User đã hết hạn thì xóa + ghi log, không hồi sinh bằng cách lưu IMAP mới
    if (existingUser && existingUser.expires_at && new Date(existingUser.expires_at).getTime() <= Date.now()) {
      try {
        await supabase.from('per_deleted_users').insert({
          username,
          expires_at: existingUser.expires_at,
          reason: 'hết hạn',
        });
      } catch (_) { /* bảng chưa có (SQL chưa chạy) thì bỏ qua */ }
      await supabase.from('per_users').delete().eq('id', existingUser.id);
      return res.status(400).json({ error: 'User đã hết hạn và đã bị xóa. Tạo lại user mới nếu cần.' });
    }

    let result;

    if (existingUser) {
      // Cập nhật user hiện tại
      result = await supabase
        .from('per_users')
        .update({
          imap_email,
          imap_password: encryptedPassword,
          imap_host,
          imap_port: imap_port || 993
        })
        .eq('id', existingUser.id)
        .select()
        .single();
    } else {
      // Tạo user mới
      result = await supabase
        .from('per_users')
        .insert({
          username,
          imap_email,
          imap_password: encryptedPassword,
          imap_host,
          imap_port: imap_port || 993
        })
        .select()
        .single();
    }

    if (result.error) {
      return res.status(400).json({ error: result.error.message });
    }

    // Kiểm tra lại: mật khẩu vừa lưu phải giải mã được
    const { data: saved } = await supabase.from('per_users').select('imap_password').eq('id', result.data.id).single();
    if (!saved || decrypt(saved.imap_password) !== imap_password) {
      return res.status(500).json({ error: 'Lưu không thành công: mật khẩu mã hóa xong không giải mã được, thử lưu lại.' });
    }

    res.status(200).json({
      success: true,
      user: {
        id: result.data.id,
        username: result.data.username,
        imap_email: result.data.imap_email
      }
    });
  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ error: error.message });
  }
}
