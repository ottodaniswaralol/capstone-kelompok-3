const { runDiscountJob } = require('../src/jobs/discount.job');
const { pool } = require('../src/config/db');

(async () => {
  const total = 555;
  let success = 0;
  let failed = 0;
  let skipped = 0;

  try {
    for (let i = 1; i <= total; i++) {
      try {
        const result = await runDiscountJob();

        if (result?.skipped) {
          skipped++;
        } else if (result?.ok) {
          success++;
        } else {
          failed++;
        }
      } catch (err) {
        failed++;
        console.error(`Putaran ${i} error: ${err.message}`);
      }

      if (i % 25 === 0 || i === total) {
        console.log(`Progress: ${i}/${total}`);
      }
    }

    console.log('\n=== HASIL PENGUJIAN ===');
    console.log(`Total putaran : ${total}`);
    console.log(`Berhasil      : ${success}`);
    console.log(`Gagal         : ${failed}`);
    console.log(`Dilewati      : ${skipped}`);
    console.log(`Keberhasilan  : ${((success / total) * 100).toFixed(2)}%`);
  } finally {
    await pool.end();
  }
})();
