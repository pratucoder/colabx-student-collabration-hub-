import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { ensureUploadDir } from './src/server/security.ts';
import { wsHub } from './src/server/wsHub.ts';
import { authRouter } from './src/server/routes/authRoutes.ts';
import { profileFeedRouter } from './src/server/routes/profileAndFeedRoutes.ts';
import { networkRouter } from './src/server/routes/networkRoutes.ts';
import { roomsMeetingsRouter } from './src/server/routes/roomsAndMeetingsRoutes.ts';
import { adminRouter } from './src/server/routes/adminRoutes.ts';

async function startServer() {
  ensureUploadDir();
  const app = express();
  app.set('trust proxy', 1);

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.use('/api/auth', authRouter);
  app.use('/api', profileFeedRouter);
  app.use('/api', networkRouter);
  app.use('/api', roomsMeetingsRouter);
  app.use('/api/admin', adminRouter);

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
