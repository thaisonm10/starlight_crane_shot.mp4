import { spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import ffmpegPath from 'ffmpeg-static';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const FRAMES_PATTERN = path.join(PROJECT_ROOT, 'frames', 'frame_%04d.png');
const OUT_MP4 = path.join(PROJECT_ROOT, 'starlight_crane_shot.mp4');

console.log('Encoding silent 1920x816 @ 24fps MP4 (144 frames = 6.000s)...');
const res = spawnSync(
  ffmpegPath,
  [
    '-y',
    '-framerate', '24',
    '-i', FRAMES_PATTERN,
    '-frames:v', '144',
    '-an',
    '-c:v', 'libx264',
    '-preset', 'slow',
    '-crf', '15',
    '-pix_fmt', 'yuv420p',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    '-colorspace', 'bt709',
    '-movflags', '+faststart',
    OUT_MP4,
  ],
  { stdio: 'inherit' }
);

if (res.status !== 0) {
  process.exit(res.status || 1);
}
console.log(`Exported: ${OUT_MP4}`);
