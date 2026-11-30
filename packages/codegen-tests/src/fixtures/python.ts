import { spawnSync } from 'node:child_process';

const candidates = process.env.PYTHON ? [process.env.PYTHON] : ['python', 'py', 'python3'];
export const pythonCmd = candidates.find(command => spawnSync(command, ['--version'], { stdio: 'ignore' }).status === 0);
