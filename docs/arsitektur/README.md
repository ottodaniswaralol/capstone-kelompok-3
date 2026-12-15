# Diagram Arsitektur (revisi T-06)

![Diagram arsitektur ngeWARteg](arsitektur.png)

Sumber diagram: `arsitektur.html`. Setelah mengubahnya, buat ulang gambar dengan `node docs/arsitektur/render.js` (butuh Playwright).

## Perubahan dari diagram rancangan (Laporan UTS)

Catatan T-06 (temuan H-05 Sprint 1): *scheduler, payment, QR, dan peta belum eksplisit pada diagram arsitektur*. Pada revisi ini (ditandai ★):

| Komponen | Diagram rancangan | Diagram revisi |
| --- | --- | --- |
| Scheduler | Tidak ada | Modul bisnis tersendiri: diskon tiap 5 menit, batal reservasi belum bayar, voucher kedaluwarsa, reset 00.00, retry 3× |
| Pembayaran | "Simulasi Reservasi" | Reservasi & Pembayaran (booking fee Rp2.000), Midtrans Snap Sandbox sebagai layanan eksternal, webhook bertanda tangan SHA-512 |
| QR | Tidak ada | Voucher kode unik + QR di halaman pembeli; merchant memvalidasi lewat kode atau isi QR |
| Peta | Tidak ada | Peta radius 3/5/10 km di Explore; pencarian Haversine di SQL; Google Maps untuk verifikasi alamat & koordinat oleh admin |
| Lingkungan eksekusi | Web server, backend, hosting "opsional" | Netlify (frontend), Railway (API + scheduler dalam Docker, MySQL), GitHub Actions CI, staging Docker Compose |
| Basis data | 4 kelompok "MySQL" tanpa nama tabel | MySQL 8 di Railway, 11 tabel dikelompokkan sesuai ERD (`docs/erd/`) |
| Lapisan data | Daftar data | Query berparameter, transaksi `SELECT … FOR UPDATE`, migrasi otomatis |
| Kontrol akses & log | Umum | JWT 8 jam, peran per endpoint, bcrypt, rate limit, Helmet/CORS, secret di Railway; `activity_logs`, `scheduler_logs`, error handler terpusat |
