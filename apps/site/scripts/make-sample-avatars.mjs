// Makes the 8 placeholder avatars the sample data points at (/avatars/sample-N.png).
import sharp from 'sharp';
const colors = ['#2563eb', '#16a34a', '#db2777', '#ea580c', '#7c3aed', '#0891b2', '#ca8a04', '#475569'];
for (const [i, c] of colors.entries()) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="${c}"/>
    <circle cx="128" cy="100" r="46" fill="#fff" fill-opacity=".85"/><rect x="52" y="160" width="152" height="120" rx="76" fill="#fff" fill-opacity=".85"/></svg>`;
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(new URL(`../public/avatars/sample-${i + 1}.png`, import.meta.url).pathname);
}
console.log('ok');
