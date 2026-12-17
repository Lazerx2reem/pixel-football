// Loaded before a browser suite on GitHub's machines (NODE_OPTIONS=--import ./tools/ci_launch.mjs;
// .github/workflows/browser-tests.yml). The suites ask Chromium for the Mac's GPU
// (--use-angle=metal). On Linux there is no GPU: the same launch, drawn in software. online_test
// always draws in software: with the GPU flags its guest page never shows the goal replay.
// Suites run by hand never load this file.
import { chromium } from 'playwright';

const GPU = ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal'];
const launch = chromium.launch.bind(chromium);
const online = /online_test/.test(process.argv[1] || '');

chromium.launch = (o = {}) => {
  let args = o.args || [];
  if (process.platform !== 'darwin' || online) {
    args = args.filter((a) => !GPU.includes(a));
    args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
  }
  return launch({ ...o, args });
};
