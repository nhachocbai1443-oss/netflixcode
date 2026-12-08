import Imap from 'imap';
import { simpleParser } from 'mailparser';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

// ─── Giải mã mật khẩu IMAP (AES-256-CBC, key chuẩn hóa qua SHA-256) ─────────
function decrypt(text) {
  if (!text) return text;
  if (!process.env.ENCRYPTION_KEY) return text;
  if (!text.includes(':')) return text;
  try {
    const key = crypto.createHash('sha256').update(process.env.ENCRYPTION_KEY).digest();
    const parts = text.split(':');
    const iv = Buffer.from(parts.shift(), 'hex');
    const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
    return Buffer.concat([
      decipher.update(Buffer.from(parts.join(':'), 'hex')),
      decipher.final(),
    ]).toString();
  } catch (err) {
    console.error('Decryption error:', err);
    throw new Error('Failed to decrypt IMAP password');
  }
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

// ─── Extract link đăng nhập Perplexity từ HTML hoặc text ───────────────────
// mailparser decode quoted-printable nhưng giữ &amp; trong href → cần replace
function extractPerplexityLinks(html, text) {
  const out = [];
  if (html) {
    const hrefs = [...html.matchAll(/href=["']([^"']+)["']/gi)]
      .map(m => m[1].replace(/&amp;/g, '&'))
      .filter(u => u.includes('perplexity.ai'));
    out.push(...hrefs);
  }
  if (text) {
    const matches = text.match(/https?:\/\/(?:www\.)?perplexity\.ai\/[^\s"'<>\)\]\n]+/gi) || [];
    out.push(...matches.map(l => l.replace(/&amp;/g, '&').replace(/["'>)\]]+$/, '')));
  }
  return [...new Set(out)];
}

// ─── Whitelist: chỉ giữ link đăng nhập thực sự (bỏ link unsubscribe, help, ...) ─
function isSigninLink(u) {
  const low = u.toLowerCase();
  return (
    low.includes('/auth') ||
    low.includes('sign-in') ||
    low.includes('signin') ||
    low.includes('/login') ||
    low.includes('verify') ||
    low.includes('magic') ||
    low.includes('token=') ||
    low.includes('code=')
  );
}

// ─── Parse email → { code, signinLink, timestamp, subject } hoặc null ─────────
function parseEmail(parsed) {
  const emailDate = parsed.date;
  if (!emailDate) return null;

  const htmlContent = parsed.html || '';
  const textContent = parsed.text || '';
  const subject = parsed.subject || '';

  // Bỏ qua email không liên quan đến Perplexity
  const isPerplexityRelated =
    (parsed.from?.text || '').toLowerCase().includes('perplexity') ||
    subject.toLowerCase().includes('perplexity') ||
    htmlContent.toLowerCase().includes('perplexity') ||
    textContent.toLowerCase().includes('perplexity');

  if (!isPerplexityRelated) return null;

  // Link "Sign in" trong email (nút bấm) — phụ, mã 6 số mới là chính
  const allLinks = extractPerplexityLinks(htmlContent, textContent);
  const signinLink = allLinks.find(u => isSigninLink(u)) || null;

  // Ưu tiên 1: mã 6 số đứng cạnh cụm "login verification code" / "verification code"
  // (email Perplexity ghi: "you can use the login verification code directly: 189204")
  const codeContextMatch = textContent.match(
    /(?:login\s+verification\s+code|verification\s+code|login\s+code|your\s+code|code\s+directly|code\s+is)[^\d]{0,40}(\d{6})/i
  );
  if (codeContextMatch) {
    return { code: codeContextMatch[1], signinLink, timestamp: emailDate, subject: subject || 'Perplexity Email' };
  }

  // Ưu tiên 2: mã 6 số đứng trên dòng riêng (thường là OTP)
  const standaloneCode = textContent.match(/^\s*(\d{6})\s*$/m);
  if (standaloneCode) {
    return { code: standaloneCode[1], signinLink, timestamp: emailDate, subject: subject || 'Perplexity Email' };
  }

  // Ưu tiên 3: bất kỳ số 6 chữ số nào đứng độc lập (không dính vào số dài hơn)
  const anyCode = textContent.match(/(?<![0-9])(\d{6})(?![0-9])/);
  if (anyCode) {
    return { code: anyCode[1], signinLink, timestamp: emailDate, subject: subject || 'Perplexity Email' };
  }

  // Không có mã nhưng có link đăng nhập thì vẫn trả link
  if (signinLink) {
    return { code: null, signinLink, timestamp: emailDate, subject: subject || 'Perplexity Email' };
  }

  return null;
}

// ─── Search email với 4 bước fallback ────────────────────────────────────────
function searchEmails(imap, since) {
  return new Promise((resolve, reject) => {
    // Bước 1: OR (FROM perplexity) (SUBJECT perplexity) — bắt cả email gốc lẫn forward
    imap.search([['OR', ['FROM', 'perplexity'], ['SUBJECT', 'perplexity']], ['SINCE', since]], (err, results) => {
      if (!err && results && results.length > 0) return resolve(results);

      // Bước 2: chỉ FROM perplexity
      imap.search([['FROM', 'perplexity'], ['SINCE', since]], (err2, results2) => {
        if (!err2 && results2 && results2.length > 0) return resolve(results2);

        // Bước 3: chỉ SUBJECT perplexity (bắt email forward "Fwd: ...perplexity...")
        imap.search([['SUBJECT', 'perplexity'], ['SINCE', since]], (err3, results3) => {
          if (!err3 && results3 && results3.length > 0) return resolve(results3);

          // Bước 4: lấy tất cả email 7 ngày gần nhất, tự lọc theo nội dung
          imap.search([['SINCE', since]], (err4, results4) => {
            if (err4 || !results4 || results4.length === 0) {
              return reject(new Error('Không tìm thấy email nào trong 7 ngày gần nhất.'));
            }
            resolve(results4);
          });
        });
      });
    });
  });
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader('Access-Control-Allow-Headers', 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version');

  if (req.method === 'OPTIONS') { res.status(200).end(); return; }

  const { userId } = req.query;
  if (!userId || typeof userId !== 'string') {
    return res.status(400).json({ message: 'Invalid or missing userId parameter' });
  }

  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);

  // Tổng timeout 55s (Vercel function limit 60s)
  const requestTimeout = setTimeout(() => {
    if (!res.headersSent) {
      res.status(504).json({ message: 'Request timeout: Email fetch took too long' });
    }
  }, 55000);

  try {
    // ── Lấy user ────────────────────────────────────────────────────────────
    const { data: user, error: userError } = await supabase
      .from('per_users').select('*').eq('id', userId).single();

    if (userError || !user) {
      clearTimeout(requestTimeout);
      return res.status(404).json({ message: 'User not found' });
    }

    // Chặn user đã quá hạn: xóa + ghi log rồi báo hết hạn
    if (user.expires_at && new Date(user.expires_at).getTime() <= Date.now()) {
      clearTimeout(requestTimeout);
      await purgeExpiredUsers(supabase);
      return res.status(403).json({ message: 'Tài khoản đã hết hạn. Liên hệ admin để được cấp lại quyền truy cập.' });
    }

    // ── Xác định IMAP config (riêng → shared) ───────────────────────────────
    let imapEmail    = user.imap_email;
    let imapPassword = user.imap_password;
    let imapHost     = user.imap_host;
    let imapPort     = user.imap_port;

    if (!imapEmail || !imapHost || !imapPassword) {
      const { data: shared } = await supabase
        .from('per_imap_config').select('email, password, host, port')
        .eq('is_shared', true).single();

      if (shared && shared.email && shared.host && shared.password) {
        imapEmail    = shared.email;
        imapPassword = shared.password;
        imapHost     = shared.host;
        imapPort     = shared.port;
      } else {
        clearTimeout(requestTimeout);
        return res.status(400).json({ message: 'IMAP configuration incomplete for this user' });
      }
    }

    const decryptedPassword = decrypt(imapPassword);

    // ── Kết nối IMAP ────────────────────────────────────────────────────────
    const imap = new Imap({
      user: imapEmail,
      password: decryptedPassword,
      host: imapHost,
      port: imapPort || 993,
      tls: true,
      tlsOptions: { rejectUnauthorized: false },
      connTimeout: 15000,
      authTimeout: 15000,
    });

    const result = await new Promise((resolve, reject) => {
      let settled = false;
      const settle = (fn, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(imapTimeout);
        try { imap.end(); } catch (_) {}
        fn(val);
      };

      // IMAP timeout 50s
      const imapTimeout = setTimeout(() => {
        settle(reject, new Error('IMAP operation timeout — kết nối email quá chậm, vui lòng thử lại.'));
      }, 50000);

      imap.once('ready', async () => {
        try {
          await new Promise((res2, rej2) => imap.openBox('INBOX', true, (e) => e ? rej2(e) : res2()));

          const since = new Date();
          since.setDate(since.getDate() - 7);

          // Tìm email: bắt cả email gốc từ Perplexity lẫn email forward
          const results = await searchEmails(imap, since);

          // Lấy 20 email gần nhất để tăng khả năng tìm thấy
          const toFetch = results.slice(-20);
          const parsed_emails = [];
          let processedCount = 0;

          const f = imap.fetch(toFetch, { bodies: '' });

          f.on('message', (msg) => {
            msg.on('body', (stream) => {
              simpleParser(stream, (err, parsed) => {
                processedCount++;
                if (!err && parsed) {
                  const r = parseEmail(parsed);
                  if (r) parsed_emails.push(r);
                }

                if (processedCount >= toFetch.length) {
                  if (parsed_emails.length === 0) {
                    return settle(reject, new Error('Không tìm thấy email Perplexity nào có mã hoặc link hợp lệ trong 7 ngày gần nhất.'));
                  }

                  // Lọc email trong 10 phút gần nhất (mã Perplexity chỉ sống 5 phút)
                  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
                  const recent = parsed_emails.filter(e => new Date(e.timestamp) >= tenMinutesAgo);

                  if (recent.length === 0) {
                    return settle(reject, new Error('Không tìm thấy email Perplexity trong 10 phút gần nhất. Vui lòng yêu cầu Perplexity gửi lại mã và thử lại.'));
                  }

                  // Lấy email mới nhất
                  recent.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
                  const best = recent[0];

                  settle(resolve, { code: best.code || null, signinLink: best.signinLink || null, householdLink: null, timestamp: best.timestamp, emailSubject: best.subject });
                }
              });
            });
          });

          f.once('error', (err) => settle(reject, err));
          f.once('end', () => {});

        } catch (e) {
          settle(reject, e);
        }
      });

      imap.once('error', (err) => settle(reject, err));
      try { imap.connect(); } catch (e) { settle(reject, e); }
    });

    clearTimeout(requestTimeout);
    res.status(200).json(result);

  } catch (error) {
    clearTimeout(requestTimeout);
    let errorMessage = error.message || 'Unknown error occurred';
    if (error.message?.includes('ECONNREFUSED')) errorMessage = 'Không thể kết nối đến email server.';
    else if (error.message?.includes('ENOTFOUND')) errorMessage = 'Không tìm thấy email server. Kiểm tra lại IMAP host.';
    else if (error.message?.includes('ETIMEDOUT')) errorMessage = 'Kết nối email server bị timeout.';
    else if (error.message?.includes('Invalid login') || error.message?.includes('Authentication failed')) errorMessage = 'Sai email hoặc mật khẩu IMAP.';
    else if (error.message?.includes('IMAP operation timeout')) errorMessage = error.message;
    console.error('Fetch Code Error:', error);
    res.status(500).json({ message: errorMessage });
  }
}
