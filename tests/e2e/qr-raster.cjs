// AC-63 (part 1): rasterises the QR SVGs the way a slide program would show them,
// at slide-like sizes, and the transparent PNG on the deck's backgrounds.
// Output goes to tests/output/ for tests/qr-verify.py to decode.
const fs = require('fs');
const path = require('path');
const { launch, ROOT, OUT } = require('./lib.cjs');

const BACKGROUNDS = { ivory: '#F6F3EA', sage: '#DDE3D3', white: '#FFFFFF' };

(async () => {
  const browser = await launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const svgPlain = fs.readFileSync(path.join(ROOT, 'qr', 'qr.svg'), 'utf8');
  const svgSlide = fs.readFileSync(path.join(ROOT, 'qr', 'qr-slide.svg'), 'utf8');
  const pngSlide = fs.readFileSync(path.join(ROOT, 'qr', 'qr-slide.png')).toString('base64');
  const jobs = [];
  for (const width of [300, 600]) {
    jobs.push({ name: `qr-svg-${width}.png`, html: svgPlain, bg: '#FFFFFF', width });
    for (const [bgName, bg] of Object.entries(BACKGROUNDS)) {
      jobs.push({ name: `qr-slide-svg-${bgName}-${width}.png`, html: svgSlide, bg, width });
      jobs.push({ name: `qr-slide-png-${bgName}-${width}.png`, html: `<img src="data:image/png;base64,${pngSlide}">`, bg, width });
    }
  }
  for (const j of jobs) {
    await page.setViewportSize({ width: j.width + 80, height: Math.round(j.width * 1.25) + 80 });
    await page.setContent(`<style>body{margin:0;padding:40px;background:${j.bg}} svg,img{display:block;width:${j.width}px;height:auto}</style>${j.html}`);
    await page.waitForTimeout(100);
    await page.screenshot({ path: OUT(j.name), fullPage: true });
  }
  console.log(`rasterised ${jobs.length} images into tests/output/`);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
