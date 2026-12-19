import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { requireAuth, type AuthRequest } from './src/server/authMiddleware.ts';
import {
  ensureUploadDir,
  isAllowedDocumentOrImage,
  rateLimit,
  resolveSafeStoragePath,
  saveUploadedBuffer,
} from './src/server/security.ts';
import { wsHub } from './src/server/wsHub.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

async function startServer() {
  ensureUploadDir();
  const app = express();
  app.set('trust proxy', 1);

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, storage: 'firebase-firestore' });
  });

  // Binary file upload handler (metadata is persisted in Firestore on the client)
  app.post(
    '/api/files/upload',
    rateLimit(40, 60 * 1000),
    requireAuth,
    upload.single('file'),
    (req: AuthRequest, res) => {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'File is required.' });
      }
      if (!isAllowedDocumentOrImage(file.mimetype)) {
        return res.status(400).json({ error: 'Supported file types: JPG, PNG, WEBP, or PDF.' });
      }
      const storageKey = saveUploadedBuffer(file.buffer, file.originalname);
      return res.status(201).json({
        storageKey,
        originalName: file.originalname,
        mimeType: file.mimetype,
        sizeBytes: file.size,
      });
    }
  );

  app.get('/api/files/:key', requireAuth, (req: AuthRequest, res) => {
    const key = String(req.params.key || '').trim();
    if (!/^[a-zA-Z0-9._\-]+$/.test(key)) {
      return res.status(400).json({ error: 'Invalid file key.' });
    }
    const filePath = resolveSafeStoragePath(key);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found.' });
    }
    return res.sendFile(filePath);
  });

  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!err) return next();
    const anyErr = err as { code?: string; message?: string; status?: number };
    if (anyErr.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Uploaded file exceeds the 8MB size limit.' });
    }
    return res.status(anyErr.status || 400).json({ error: anyErr.message || 'Request failed.' });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const server = http.createServer(app);
  wsHub.attach(server);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '0.0.0.0', () => {
    console.log(`CampusConnect server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start CampusConnect server:', err);
  process.exit(1);
});
