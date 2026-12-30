// Runs a browser suite in another Chromium-based browser than the one Playwright downloads:
//   PF_BROWSER=/Applications/Dia.app/Contents/MacOS/Dia NODE_OPTIONS='--import ./tools/browser_pick.mjs' node tools/playtest_moments.mjs
// PF_BROWSER is the browser's executable. Without it this file changes nothing. The suites' own
// launch options (the GPU flags, headless) are kept. GitHub's machines use tools/ci_launch.mjs.
import { chromium } from 'playwright';

const path = process.env.PF_BROWSER;
if (path) {
  const launch = chromium.launch.bind(chromium);
  chromium.launch = (o = {}) => launch({ ...o, executablePath: path });
}
