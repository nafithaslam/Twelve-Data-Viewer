import { copyFile } from 'node:fs/promises';

for (const file of ['index.html', 'vanilla.html', 'multiple.html', 'embedded.html', 'embedded-chart.html', 'style.css']) await copyFile(`examples/${file}`, `dist/examples/${file}`);
console.log('Vanilla HTML, IIFE, multiple-instance and embedded examples copied.');
