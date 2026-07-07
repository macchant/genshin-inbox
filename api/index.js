/**
 * API Endpoint for Akasa Support System
 * Vercel Serverless Function with Supabase
 */

// Config
const CONFIG = {
  adminToken: process.env.ADMIN_TOKEN || 'akasa-admin-2026-secure',
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramAdminChatId: process.env.TELEGRAM_ADMIN_ID || '',
  supabaseUrl: process.env.SUPABASE_URL || '',
  supabaseKey: process.env.SUPABASE_SERVICE_KEY || '', // Use service key for server-side
  recaptchaSecretKey: process.env.RECAPTCHA_SECRET_KEY || '' // Google reCAPTCHA v2 secret key
};

// Rate limiting (in-memory, resets on cold start)
const rateLimitMap = new Map();
const RATE_LIMIT_SUBMIT = 5; // max submissions per UID per minute
const RATE_LIMIT_WINDOW = 60000; // 1 minute

// CAPTCHA tokens (in-memory, for server-side validation)
const captchaTokens = new Map();
const CAPTCHA_EXPIRY = 300000; // 5 minutes

function checkRateLimit(identifier, limit = RATE_LIMIT_SUBMIT) {
  const now = Date.now();
  const record = rateLimitMap.get(identifier);

  if (record) {
    // Check if window has passed
    if (now - record.start > RATE_LIMIT_WINDOW) {
      rateLimitMap.set(identifier, { start: now, count: 1 });
      return true;
    }
    // Within window, check limit
    if (record.count >= limit) {
      return false;
    }
    record.count++;
  } else {
    rateLimitMap.set(identifier, { start: now, count: 1 });
  }
  return true;
}

// Generate a CAPTCHA token for client
function generateCaptchaToken() {
  const num1 = Math.floor(Math.random() * 10) + 1;
  const num2 = Math.floor(Math.random() * 10) + 1;
  const answer = num1 + num2;
  const token = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  captchaTokens.set(token, answer);

  // Clean up expired tokens
  const now = Date.now();
  for (const [key, value] of captchaTokens) {
    if (now - parseInt(key.split('-')[0]) > CAPTCHA_EXPIRY) {
      captchaTokens.delete(key);
    }
  }

  return { token, num1, num2 };
}

// Verify CAPTCHA token
function verifyCaptchaToken(token, answer) {
  if (!token || !answer) return false;
  const correct = captchaTokens.get(token);
  if (!correct) return false;

  const isValid = parseInt(answer) === correct;
  if (isValid) {
    captchaTokens.delete(token); // One-time use
  }
  return isValid;
}

// Verify Google reCAPTCHA v2 token
async function verifyRecaptcha(token) {
  // If no secret key is configured, skip reCAPTCHA verification
  if (!CONFIG.recaptchaSecretKey) {
    console.log('reCAPTCHA not configured, skipping verification');
    return true;
  }

  if (!token) return false;

  try {
    const response = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `secret=${CONFIG.recaptchaSecretKey}&response=${token}`
    });
    const data = await response.json();
    return data.success;
  } catch (error) {
    console.error('reCAPTCHA verification error:', error);
    return false;
  }
}

// Supabase fetch helper with better error handling
async function supabaseFetch(endpoint, options = {}) {
  if (!CONFIG.supabaseUrl || !CONFIG.supabaseKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_KEY environment variables are required');
  }

  const url = `${CONFIG.supabaseUrl}/rest/v1/${endpoint}`;

  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'apikey': CONFIG.supabaseKey,
      'Authorization': `Bearer ${CONFIG.supabaseKey}`,
      'Prefer': 'return=representation',
      ...options.headers
    }
  });

  // Handle different response status codes
  if (!res.ok) {
    let errorMsg = `HTTP ${res.status}`;
    try {
      const errorData = await res.json();
      if (errorData.message) errorMsg = errorData.message;
      else if (errorData.error) errorMsg = errorData.error;
    } catch (e) {
      // If JSON parsing fails, use status text
      errorMsg = res.statusText || errorMsg;
    }
    throw new Error(errorMsg);
  }

  return options.method === 'DELETE' ? null : res.json();
}

// Send Telegram notification (optional)
async function sendTelegramNotification(message) {
  if (!CONFIG.telegramBotToken || !CONFIG.telegramAdminChatId) return;

  try {
    await fetch(`https://api.telegram.org/bot${CONFIG.telegramBotToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: CONFIG.telegramAdminChatId,
        text: message,
        parse_mode: 'HTML'
      })
    });
  } catch (error) {
    console.error('Telegram error:', error);
  }
}

// Main handler
module.exports = async (req, res) => {
  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  // Handle preflight
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Only allow POST
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  const { action, ...payload } = req.body || {};

  if (!action) {
    return res.status(400).json({ success: false, error: 'Action required' });
  }

  // Log incoming request for debugging
  console.log(`[${new Date().toISOString()}] Action: ${action}`);

  // Route actions
  try {
    switch (action) {
      case 'submit': {
        const { playerName, uid, message, contactMethod, captchaToken, captchaAnswer, recaptchaToken } = payload;

        // Verify reCAPTCHA first (if configured)
        if (CONFIG.recaptchaSecretKey) {
          const isHuman = await verifyRecaptcha(recaptchaToken);
          if (!isHuman) {
            return res.status(400).json({
              success: false,
              error: 'reCAPTCHA verification failed. Please try again.'
            });
          }
        }

        // Server-side math CAPTCHA validation (always required)
        if (!verifyCaptchaToken(captchaToken, captchaAnswer)) {
          return res.status(400).json({
            success: false,
            error: 'CAPTCHA verification failed. Please refresh and try again.'
          });
        }

        // Validation
        if (!playerName || !playerName.trim()) {
          return res.status(400).json({ success: false, error: 'Player name is required' });
        }
        if (!uid || uid.length < 4 || uid.length > 20) {
          return res.status(400).json({ success: false, error: 'Invalid UID format (must be 4-20 characters)' });
        }
        if (!message || !message.trim()) {
          return res.status(400).json({ success: false, error: 'Message is required' });
        }
        if (message.length > 2000) {
          return res.status(400).json({ success: false, error: 'Message too long (max 2000 characters)' });
        }

        // Rate limiting check
        if (!checkRateLimit(uid)) {
          return res.status(429).json({
            success: false,
            error: 'Too many submissions. Please wait a minute before trying again.'
          });
        }

        // Save to Supabase
        const newMessage = await supabaseFetch('messages', {
          method: 'POST',
          body: JSON.stringify({
            player_name: playerName.trim(),
            uid: uid.trim(),
            message: message.trim(),
            contact_method: contactMethod?.trim() || '',
            sender_type: 'web'
          })
        });

        const msg = Array.isArray(newMessage) ? newMessage[0] : newMessage;

        if (!msg || !msg.id) {
          throw new Error('Failed to create message - no ID returned');
        }

        // Notify admin via Telegram
        if (CONFIG.telegramBotToken && CONFIG.telegramAdminChatId) {
          const tgMsg = `🌐 <b>New Support Request!</b>\n\n` +
            `👤 <b>Player:</b> ${msg.player_name}\n` +
            `🆔 <b>UID:</b> <code>${msg.uid}</code>\n\n` +
            `💬 <b>Message:</b>\n${msg.message}\n\n` +
            `📅 <b>Time:</b> ${new Date().toLocaleString()}\n` +
            `📎 <b>Ref:</b> <code>#${msg.id.slice(0, 8)}</code>`;

          // Send Telegram notification (fire and forget)
          fetch(`https://api.telegram.org/bot${CONFIG.telegramBotToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: CONFIG.telegramAdminChatId,
              text: tgMsg,
              parse_mode: 'HTML'
            })
          }).catch(e => console.error('Telegram send error:', e));
        }

        console.log(`[${new Date().toISOString()}] Message created: ${msg.id}`);
        return res.status(200).json({
          success: true,
          refId: msg.id,
          message: 'Message sent successfully'
        });
      }

      case 'get_messages': {
        const { token } = payload;

        if (token !== CONFIG.adminToken) {
          return res.status(401).json({ success: false, error: 'Unauthorized' });
        }

        let url = 'messages?select=*&order=created_at.desc';
        const { status } = payload;
        if (status && status !== 'all') {
          url += `&status=eq.${status}`;
        }

        const messages = await supabaseFetch(url);
        return res.status(200).json({ success: true, messages: messages || [] });
      }

      case 'get_messages_by_uid': {
        const { uid } = payload;

        if (!uid) {
          return res.status(400).json({ success: false, error: 'UID is required' });
        }

        // Validate UID format
        if (!/^\d{4,20}$/.test(uid)) {
          return res.status(400).json({ success: false, error: 'Invalid UID format' });
        }

        const messages = await supabaseFetch(
          `messages?uid=eq.${encodeURIComponent(uid)}&select=*&order=created_at.desc`
        );

        return res.status(200).json({
          success: true,
          messages: messages || [],
          count: (messages || []).length
        });
      }

      case 'reply': {
        const { token, msg_id, reply } = payload;

        if (token !== CONFIG.adminToken) {
          return res.status(401).json({ success: false, error: 'Unauthorized' });
        }

        if (!msg_id || !reply) {
          return res.status(400).json({ success: false, error: 'Invalid parameters' });
        }

        if (reply.length > 2000) {
          return res.status(400).json({ success: false, error: 'Reply too long (max 2000 characters)' });
        }

        const updated = await supabaseFetch(`messages?id=eq.${msg_id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            reply: reply.trim(),
            replied_by: 'admin',
            replied_at: new Date().toISOString(),
            status: 'replied'
          })
        });

        if (!updated || updated.length === 0) {
          return res.status(404).json({ success: false, error: 'Message not found' });
        }

        // Notify via Telegram
        if (CONFIG.telegramBotToken) {
          const tgMsg = `✅ <b>Reply Sent!</b>\n\n` +
            `📎 <b>Ref:</b> <code>#${msg_id.slice(0, 8)}</code>\n` +
            `💬 <b>Reply:</b>\n${reply}`;
          sendTelegramNotification(tgMsg);
        }

        console.log(`[${new Date().toISOString()}] Reply sent to: ${msg_id}`);
        return res.status(200).json({ success: true, message: 'Reply sent' });
      }

      case 'get_stats': {
        const { token } = payload;

        if (token !== CONFIG.adminToken) {
          return res.status(401).json({ success: false, error: 'Unauthorized' });
        }

        const messages = await supabaseFetch('messages?select=created_at,status');
        const today = new Date().toISOString().split('T')[0];
        const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

        const stats = {
          total: messages.length,
          pending: messages.filter(m => m.status === 'pending').length,
          replied: messages.filter(m => m.status === 'replied').length,
          resolved: messages.filter(m => m.status === 'resolved').length,
          today: messages.filter(m => m.created_at && m.created_at.startsWith(today)).length,
          week: messages.filter(m => m.created_at && m.created_at >= weekAgo).length
        };

        return res.status(200).json({ success: true, stats });
      }

      case 'get_captcha': {
        // Generate a new CAPTCHA for the client
        const captcha = generateCaptchaToken();
        return res.status(200).json({
          success: true,
          captchaToken: captcha.token,
          num1: captcha.num1,
          num2: captcha.num2
        });
      }

      case 'resolve': {
        const { token, msg_id } = payload;

        if (token !== CONFIG.adminToken) {
          return res.status(401).json({ success: false, error: 'Unauthorized' });
        }

        await supabaseFetch(`messages?id=eq.${msg_id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'resolved' })
        });

        return res.status(200).json({ success: true });
      }

      case 'ping': {
        // Health check endpoint
        return res.status(200).json({
          success: true,
          status: 'ok',
          timestamp: new Date().toISOString(),
          hasSupabase: !!(CONFIG.supabaseUrl && CONFIG.supabaseKey)
        });
      }

      default:
        return res.status(400).json({ success: false, error: 'Unknown action' });
    }
  } catch (error) {
    console.error(`[${new Date().toISOString()}] API Error:`, error);

    // Return more helpful error messages
    const errorMessage = error.message || 'Internal server error';

    // Check for specific error types
    if (errorMessage.includes('SUPABASE_URL') || errorMessage.includes('environment variables')) {
      return res.status(500).json({
        success: false,
        error: 'Database not configured. Please contact the administrator.'
      });
    }

    if (errorMessage.includes('relation') && errorMessage.includes('does not exist')) {
      return res.status(500).json({
        success: false,
        error: 'Database table not found. Please run the database setup script.'
      });
    }

    if (errorMessage.includes('Invalid JWT') || errorMessage.includes('401')) {
      return res.status(500).json({
        success: false,
        error: 'Database authentication failed. Please check API keys.'
      });
    }

    return res.status(500).json({ success: false, error: errorMessage });
  }
};
