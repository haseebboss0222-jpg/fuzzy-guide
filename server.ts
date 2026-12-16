import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BOOTSTRAPPED_ADMIN_EMAIL = 'haseebboss0222@gmail.com';
const PORT = Number(process.env.PORT) || 3000;

interface FirebaseAppletConfig {
  projectId?: string;
}

function loadFirebaseProjectId(): string | null {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    const projectId = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
    if (!projectId || projectId === 'remixed-project-id') {
      return null;
    }
    return projectId;
  } catch {
    return null;
  }
}

function getFirebaseAdminAuth() {
  const projectId = loadFirebaseProjectId();
  if (!projectId) return null;
  const adminApp = getApps().length ? getApp() : initializeApp({ projectId });
  return getAuth(adminApp);
}

function normalizePhoneToE164Digits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('92')) return digits;
  if (digits.startsWith('0')) return `92${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('3')) return `92${digits}`;
  return digits;
}

async function verifyAdminBearerToken(req: Request): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const authHeader = req.headers.authorization;
  const bearerMatch =
    typeof authHeader === 'string' ? authHeader.match(/^Bearer\s+(.+)$/i) : null;
  const idToken = bearerMatch?.[1]?.trim();

  if (!idToken) {
    return { ok: false, status: 401, error: 'Authentication required' };
  }

  const adminAuth = getFirebaseAdminAuth();
  if (!adminAuth) {
    return { ok: false, status: 500, error: 'Firebase project not configured' };
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const decodedEmail =
      typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
    const emailVerified = decoded.email_verified === true;
    if (!emailVerified || decodedEmail !== BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
      return { ok: false, status: 403, error: 'Admin authorization required' };
    }
    return { ok: true };
  } catch {
    return { ok: false, status: 401, error: 'Invalid authentication token' };
  }
}

function isWhatsappCloudApiConfigured(): {
  configured: boolean;
  accessToken: string;
  phoneNumberId: string;
} {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '';
  const configured = Boolean(accessToken && phoneNumberId && /^\d{5,30}$/.test(phoneNumberId));
  return { configured, accessToken, phoneNumberId };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/whatsapp-status', async (req: Request, res: Response) => {
    const authResult = await verifyAdminBearerToken(req);
    if (!authResult.ok) {
      res.status(authResult.status).json({ configured: false, error: authResult.error });
      return;
    }
    const { configured } = isWhatsappCloudApiConfigured();
    res.status(200).json({ configured });
  });

  app.post('/api/notify-seller-approval', async (req: Request, res: Response) => {
    const authResult = await verifyAdminBearerToken(req);
    if (!authResult.ok) {
      res.status(authResult.status).json({
        sent: false,
        configured: false,
        error: authResult.error,
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const rawTitle = typeof body.title === 'string' ? body.title.trim() : '';
    const rawAppName = typeof body.appName === 'string' ? body.appName.trim() : '';

    const normalizedPhone = normalizePhoneToE164Digits(rawPhone);
    if (!normalizedPhone || normalizedPhone.length < 10 || normalizedPhone.length > 15) {
      res.status(400).json({ sent: false, configured: false, error: 'Valid seller phone is required' });
      return;
    }

    if (!rawTitle || rawTitle.length > 160) {
      res.status(400).json({ sent: false, configured: false, error: 'Valid post title is required' });
      return;
    }

    const safeAppName = (rawAppName || 'H Listing').slice(0, 60);
    const safeTitle = rawTitle.slice(0, 140);
    const messageBody = `Your post has been approved by ${safeAppName}, also tell us about your feedback, thanks for using ${safeAppName}\nAd: ${safeTitle}`;

    const { configured, accessToken, phoneNumberId } = isWhatsappCloudApiConfigured();
    if (!configured) {
      res.status(200).json({ sent: false, configured: false });
      return;
    }

    try {
      const graphResponse = await fetch(
        `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: normalizedPhone,
            type: 'text',
            text: {
              preview_url: false,
              body: messageBody,
            },
          }),
          signal: AbortSignal.timeout(10000),
        }
      );

      if (!graphResponse.ok) {
        const errPayload = (await graphResponse.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        res.status(502).json({
          sent: false,
          configured: true,
          error: errPayload?.error?.message || 'WhatsApp Cloud API delivery failed',
        });
        return;
      }

      res.status(200).json({ sent: true, configured: true });
    } catch {
      res.status(502).json({
        sent: false,
        configured: true,
        error: 'Unable to reach WhatsApp Cloud API',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
