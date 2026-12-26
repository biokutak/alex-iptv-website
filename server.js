const express = require('express');
const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 10000;
const ALLOWED_ORIGIN = 'https://alex-iptv-website.onrender.com';

app.disable('x-powered-by');

// The public website and Telegram API are on different Render subdomains.
// Handle the browser's CORS preflight before JSON parsing or route handling.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin === ALLOWED_ORIGIN) {
    res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }

  if (req.method === 'OPTIONS' && ['/api/telegram-request', '/api/visit-stats', '/api/referral-code'].includes(req.path)) {
    if (origin !== ALLOWED_ORIGIN) return res.status(403).end();
    return res.status(204).end();
  }
  next();
});

app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(__dirname)));

const allowedTypes = new Set(['test', 'package']);
const allowedPlans = new Set(['1 mesec', '3 meseca', '6 meseci', '12 meseci']);
const prices = { '1 mesec': '1.000 RSD', '3 meseca': '2.500 RSD', '6 meseci': '5.000 RSD', '12 meseci': '10.000 RSD' };
const esc = (v) => String(v ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// Persistent website visit counter stored in Neon PostgreSQL.
const { Pool } = require('pg');
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000
});
pool.on('error', err => console.error('PostgreSQL idle client error:', err.message));

// Referral codes remain on their existing storage path; only visit statistics
// are moved to PostgreSQL in this change.
const referralDir = process.env.REFERRAL_DATA_DIR || process.env.COUNTER_DATA_DIR || path.join(__dirname, 'data');
const referralFile = path.join(referralDir, 'referral-codes.json');
async function updateCounter(visitorId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO alex_daily_visitors (visit_date, visitor_id)
       VALUES ((NOW() AT TIME ZONE 'Europe/Belgrade')::date, $1)
       ON CONFLICT (visit_date, visitor_id) DO NOTHING
       RETURNING visit_date`,
      [visitorId]
    );
    if (inserted.rowCount > 0) {
      const visitDate = inserted.rows[0].visit_date;
      await client.query(
        `INSERT INTO alex_daily_visits (visit_date, unique_visitors)
         VALUES ($1, 1)
         ON CONFLICT (visit_date)
         DO UPDATE SET unique_visitors = alex_daily_visits.unique_visitors + 1`,
        [visitDate]
      );
      await client.query(
        'UPDATE alex_visit_stats SET total = total + 1, updated_at = NOW() WHERE id = 1'
      );
    }
    await client.query(
      `DELETE FROM alex_daily_visitors
       WHERE visit_date < (NOW() AT TIME ZONE 'Europe/Belgrade')::date - 400`
    );
    await client.query(
      `DELETE FROM alex_daily_visits
       WHERE visit_date < (NOW() AT TIME ZONE 'Europe/Belgrade')::date - 400`
    );
    const result = await client.query(
      `SELECT s.total::text AS total,
              COALESCE(d.unique_visitors, 0)::text AS today,
              (NOW() AT TIME ZONE 'Europe/Belgrade')::date::text AS date
       FROM alex_visit_stats s
       LEFT JOIN alex_daily_visits d
         ON d.visit_date = (NOW() AT TIME ZONE 'Europe/Belgrade')::date
       WHERE s.id = 1`
    );
    await client.query('COMMIT');
    if (!result.rows.length) throw new Error('Visit statistics row is missing.');
    return {
      total: Number(result.rows[0].total),
      today: Number(result.rows[0].today),
      date: result.rows[0].date
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
app.get('/api/visit-stats', async (req, res) => {
  try {
    const visitorId = String(req.query.visitorId || '');
    if (!/^[a-f0-9-]{16,80}$/i.test(visitorId)) return res.status(400).json({ error: 'Nevažeći ID posetioca.' });
    const stats = await updateCounter(visitorId);
    res.setHeader('Cache-Control', 'no-store');
    return res.json(stats);
  } catch (err) {
    console.error('Visit counter error:', err.message);
    return res.status(503).json({ error: 'Statistika trenutno nije dostupna.' });
  }
});
let referralSchemaReady;
async function ensureReferralSchema(){
  if(!referralSchemaReady){
    referralSchemaReady=(async()=>{
      await pool.query(`CREATE TABLE IF NOT EXISTS public.alex_referral_codes (
        owner_key varchar(80) PRIMARY KEY,
        code varchar(13) NOT NULL UNIQUE,
        owner_email varchar(254),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT alex_referral_codes_code_format CHECK (code ~ '^ALEX-[A-F0-9]{8}
app.get('/health', (_req, res) => res.json({ ok: true }));

app.post('/api/telegram-request', async (req, res) => {
  console.log('Received Telegram request:', String(req.body?.type || 'unknown'));
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.error('Telegram configuration missing:', { tokenPresent: Boolean(token), chatIdPresent: Boolean(chatId) });
    return res.status(503).json({ error: 'Slanje zahteva trenutno nije podešeno. Pokušaj kasnije.' });
  }

  const type = String(req.body?.type || '');
  const email = String(req.body?.email || '').trim();
  const name = String(req.body?.name || '').trim();
  const phone = String(req.body?.phone || '').trim();
  const referralCode = String(req.body?.referralCode || '').trim().slice(0,40);
  const plan = String(req.body?.plan || '').trim();
  if (!allowedTypes.has(type)) return res.status(400).json({ error: 'Nepoznat tip zahteva.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: 'Unesi ispravnu e-mail adresu.' });
  if (type === 'package' && (!name || name.length > 120 || !phone || phone.length > 60)) return res.status(400).json({ error: 'Unesi ime i prezime i broj telefona.' });
  if (type === 'package' && !allowedPlans.has(plan)) return res.status(400).json({ error: 'Izaberi važeći paket.' });

  let referralOwnerEmail = '';
  if (type === 'package' && referralCode) {
    if (!/^ALEX-[A-F0-9]{8}$/.test(referralCode.toUpperCase())) return res.status(400).json({ error: 'Kod preporuke nije ispravan.' });
    try {
      await ensureReferralSchema();
      const referral = await pool.query('SELECT owner_email FROM public.alex_referral_codes WHERE code=$1', [referralCode.toUpperCase()]);
      if (!referral.rows.length) return res.status(400).json({ error: 'Kod preporuke nije pronađen. Proveri kod ili zatraži novi od prijatelja.' });
      referralOwnerEmail = String(referral.rows[0].owner_email || '').toLowerCase();
      if (!referralOwnerEmail) return res.status(400).json({ error: 'Ovaj kod još nije povezan sa e-mail adresom vlasnika. Zamoli prijatelja da ponovo poveže svoj kod.' });
      if (referralOwnerEmail === email.toLowerCase()) return res.status(400).json({ error: 'Ne možeš koristiti sopstveni kod preporuke.' });
    } catch (err) {
      console.error('Referral validation error:', err.message);
      return res.status(503).json({ error: 'Provera koda preporuke trenutno nije dostupna. Pokušaj ponovo.' });
    }
  }

  const labels = { test: '🆓 BESPLATAN IPTV TEST', package: '📦 ZAHTEV ZA IPTV PAKET' };
  const lines = [labels[type], '', `E-mail: ${esc(email)}`];
  if (type === 'package') lines.push(`Ime i prezime: ${esc(name)}`, `Telefon: ${esc(phone)}`);
  if (type === 'package') lines.push(`Paket: ${esc(plan)}`, `Cena: ${prices[plan]}`);
  if (type === 'package' && referralCode) {
    lines.push(`Kod preporuke: ${esc(referralCode.toUpperCase())}`, `Vlasnik koda: ${esc(referralOwnerEmail)}`);
  }
  lines.push('', `Vreme: ${new Date().toLocaleString('sr-RS', { timeZone: 'Europe/Belgrade' })}`);

  try {
    const tg = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: lines.join('\n'), disable_web_page_preview: true })
    });
    const result = await tg.json();
    if (!tg.ok || !result.ok) {
      console.error('Telegram API request failed:', result.description || tg.status);
      return res.status(502).json({ error: 'Telegram nije prihvatio poruku. Pokušaj ponovo kasnije.' });
    }
    console.log('Telegram notification sent successfully.');
    if (type === 'package' && referralCode) {
      try {
        await pool.query(
          `INSERT INTO public.alex_referral_events (referral_code,status) VALUES ($1,'pending_confirmation')`,
          [referralCode.toUpperCase()]
        );
      } catch (err) {
        // The Telegram request is already delivered; keep that success even if tracking is temporarily unavailable.
        console.error('Referral event tracking error:', err.message);
      }
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('Telegram send error:', err.message);
    return res.status(502).json({ error: 'Poruka trenutno nije mogla da se pošalje. Pokušaj ponovo.' });
  }
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'API ruta nije pronađena.' });
  return res.status(404).type('text/plain; charset=utf-8').send('Stranica nije pronađena.');
});

app.listen(PORT, () => console.log(`ALEX IPTV web service listening on ${PORT}`));
)
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS public.alex_referral_events (
        id bigserial PRIMARY KEY,
        referral_code varchar(13) NOT NULL REFERENCES public.alex_referral_codes(code),
        status varchar(24) NOT NULL DEFAULT 'pending_confirmation',
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT alex_referral_events_status_check CHECK (status IN ('pending_confirmation','confirmed','rejected'))
      )`);
      await pool.query('CREATE INDEX IF NOT EXISTS alex_referral_events_code_created_idx ON public.alex_referral_events (referral_code, created_at DESC)');
      // Import any codes that still exist in the old local JSON store. New writes go only to Neon.
      try{
        const legacy=JSON.parse(await fs.readFile(referralFile,'utf8'));
        for(const [key,value] of Object.entries(legacy||{})){
          const code=String(value?.code||'').toUpperCase();
          if(!/^[a-f0-9-]{16,80}$/i.test(key)||!/^ALEX-[A-F0-9]{8}$/.test(code))continue;
          const createdAt=Number.isFinite(Date.parse(value?.createdAt||''))?new Date(value.createdAt).toISOString():new Date().toISOString();
          await pool.query(
            'INSERT INTO public.alex_referral_codes (owner_key,code,created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
            [key,code,createdAt]
          );
        }
      }catch(err){if(err.code!=='ENOENT')throw err;}
    })().catch(err=>{referralSchemaReady=null;throw err;});
  }
  return referralSchemaReady;
}
app.post('/api/referral-code',async(req,res)=>{
  const key=String(req.body?.key||'').trim();
  const ownerEmail=String(req.body?.email||'').trim().toLowerCase();
  if(!/^[a-f0-9-]{16,80}$/i.test(key))return res.status(400).json({error:'Nevažeći ključ.'});
  if(ownerEmail.length>254||!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(ownerEmail))return res.status(400).json({error:'Unesi ispravnu e-mail adresu da povežemo kod sa tobom.'});
  try{
    await ensureReferralSchema();
    const existing=await pool.query('SELECT code FROM public.alex_referral_codes WHERE owner_key=$1',[key]);
    if(existing.rows.length){
      await pool.query('UPDATE public.alex_referral_codes SET owner_email=$2,updated_at=NOW() WHERE owner_key=$1',[key,ownerEmail]);
      return res.json({code:existing.rows[0].code});
    }
    for(let attempt=0;attempt<5;attempt++){
      const code='ALEX-'+crypto.randomBytes(4).toString('hex').toUpperCase();
      const inserted=await pool.query(
        'INSERT INTO public.alex_referral_codes (owner_key,code,owner_email) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING code',
        [key,code,ownerEmail]
      );
      if(inserted.rows.length)return res.json({code:inserted.rows[0].code});
      const raced=await pool.query('SELECT code FROM public.alex_referral_codes WHERE owner_key=$1',[key]);
      if(raced.rows.length){
        await pool.query('UPDATE public.alex_referral_codes SET owner_email=$2,updated_at=NOW() WHERE owner_key=$1',[key,ownerEmail]);
        return res.json({code:raced.rows[0].code});
      }
    }
    throw new Error('Could not allocate a unique referral code.');
  }catch(err){console.error('Referral code error:',err.message);return res.status(503).json({error:'Kod trenutno nije moguće napraviti. Pokušaj ponovo.'});}
});
app.get('/health', (_req, res) => res.json({ ok: true }));

app.post('/api/telegram-request', async (req, res) => {
  console.log('Received Telegram request:', String(req.body?.type || 'unknown'));
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.error('Telegram configuration missing:', { tokenPresent: Boolean(token), chatIdPresent: Boolean(chatId) });
    return res.status(503).json({ error: 'Slanje zahteva trenutno nije podešeno. Pokušaj kasnije.' });
  }

  const type = String(req.body?.type || '');
  const email = String(req.body?.email || '').trim();
  const name = String(req.body?.name || '').trim();
  const phone = String(req.body?.phone || '').trim();
  const referralCode = String(req.body?.referralCode || '').trim().slice(0,40);
  const plan = String(req.body?.plan || '').trim();
  if (!allowedTypes.has(type)) return res.status(400).json({ error: 'Nepoznat tip zahteva.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: 'Unesi ispravnu e-mail adresu.' });
  if (type === 'package' && (!name || name.length > 120 || !phone || phone.length > 60)) return res.status(400).json({ error: 'Unesi ime i prezime i broj telefona.' });
  if (type === 'package' && !allowedPlans.has(plan)) return res.status(400).json({ error: 'Izaberi važeći paket.' });

  const labels = { test: '🆓 BESPLATAN IPTV TEST', package: '📦 ZAHTEV ZA IPTV PAKET' };
  const lines = [labels[type], '', `E-mail: ${esc(email)}`];
  if (type === 'package') lines.push(`Ime i prezime: ${esc(name)}`, `Telefon: ${esc(phone)}`);
  if (type === 'package') lines.push(`Paket: ${esc(plan)}`, `Cena: ${prices[plan]}`);
  if (referralCode) lines.push(`Kod preporuke: ${esc(referralCode)}`);
  lines.push('', `Vreme: ${new Date().toLocaleString('sr-RS', { timeZone: 'Europe/Belgrade' })}`);

  try {
    const tg = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: lines.join('\n'), disable_web_page_preview: true })
    });
    const result = await tg.json();
    if (!tg.ok || !result.ok) {
      console.error('Telegram API request failed:', result.description || tg.status);
      return res.status(502).json({ error: 'Telegram nije prihvatio poruku. Pokušaj ponovo kasnije.' });
    }
    console.log('Telegram notification sent successfully.');
    return res.json({ ok: true });
  } catch (err) {
    console.error('Telegram send error:', err.message);
    return res.status(502).json({ error: 'Poruka trenutno nije mogla da se pošalje. Pokušaj ponovo.' });
  }
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'API ruta nije pronađena.' });
  return res.status(404).type('text/plain; charset=utf-8').send('Stranica nije pronađena.');
});

app.listen(PORT, () => console.log(`ALEX IPTV web service listening on ${PORT}`));
