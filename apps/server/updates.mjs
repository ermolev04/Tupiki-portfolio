import { createReadStream, readFileSync, statSync } from 'node:fs';
import { GameError } from '../../packages/core/rules.mjs';

const apkPath = () => process.env.TUPIKI_APK_PATH ?? new URL('../../runtime/latest/tupiki.apk', import.meta.url);
export function currentAppVersion() {
  const source = readFileSync(new URL('../mobile/app.config.js', import.meta.url), 'utf8');
  const code = /versionCode:\s*(\d+)/.exec(source), name = /version:\s*'([^']+)'/.exec(source);
  if (!code || !name) throw new Error('Cannot read app version');
  return { versionCode: Number(code[1]), versionName: name[1], apkUrl: '/download/app.apk' };
}
export function streamLatestApk(res, headers) {
  let stat;
  try { stat = statSync(apkPath()); } catch { throw new GameError('APK_NOT_FOUND', 'APK пока не собран.', 404); }
  res.writeHead(200, { ...headers, 'Content-Type': 'application/vnd.android.package-archive',
    'Content-Length': stat.size, 'Content-Disposition': 'attachment; filename="tupiki.apk"' });
  const stream = createReadStream(apkPath());
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}
