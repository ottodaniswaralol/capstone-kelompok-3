# Deploy dan Update: Railway (backend + MySQL) dan Netlify (frontend)

## Arsitektur

| Bagian | Layanan | Konfigurasi di repo |
| --- | --- | --- |
| MySQL | Railway (service MySQL) | `database/schema.sql`, `database/seed.sql` (dijalankan otomatis saat backend menyala) |
| Backend API + scheduler | Railway (service dari GitHub) | `railway.json` → `backend/Dockerfile` |
| Frontend | Netlify | `netlify.toml` (publish folder `frontend`) |

Alamat backend untuk frontend diatur di `frontend/js/env.js` (konstanta `RAILWAY_API`). Dibuka dari localhost, frontend otomatis memakai `http://localhost:3000/api`.

## Cara update setelah ada perubahan kode

Railway dan Netlify terhubung ke branch `main`. **Setiap push ke `main` memicu deploy ulang otomatis di keduanya.**

```bash
git pull                     # ambil perubahan terbaru teman
git add .
git commit -m "pesan perubahan"
git push origin main
```

Lalu cek:
1. Railway → service backend → **Deployments**: status terbaru **Success/Active**. Deploy Logs memuat `Database "railway" siap` dan `Scheduler diskon aktif`.
2. Netlify → **Deploys**: status terbaru **Published**.
3. Buka `https://<railway>/api/health` → `"db":"ok"`.
4. Buka situs Netlify, tekan **Ctrl+Shift+R**, panel jam menampilkan **🟢 Terhubung ke server**.

Data di MySQL Railway **tidak terhapus** saat deploy ulang (`setup-db.js` hanya membuat tabel yang belum ada dan mengisi data awal bila tabel `users` kosong).

## Variables Railway (service backend)

| Variable | Nilai |
| --- | --- |
| `RAILWAY_DOCKERFILE_PATH` | `backend/Dockerfile` (hanya bila builder tidak membaca `railway.json`) |
| `DB_HOST` `DB_PORT` `DB_USER` `DB_PASSWORD` `DB_NAME` | `${{MySQL.MYSQLHOST}}`, `${{MySQL.MYSQLPORT}}`, `${{MySQL.MYSQLUSER}}`, `${{MySQL.MYSQLPASSWORD}}`, `${{MySQL.MYSQLDATABASE}}` |
| `PORT` | `3000` |
| `NODE_ENV` | `production` |
| `TZ` | `Asia/Jakarta` |
| `JWT_SECRET` | teks acak minimal 16 karakter |
| `DEV_TOOLS` | `0` (ubah ke `1` hanya saat demo yang butuh panel jam) |
| `CORS_ORIGIN` | `https://<situs>.netlify.app` |
| `MIDTRANS_SERVER_KEY` / `MIDTRANS_CLIENT_KEY` | dari dashboard Midtrans Sandbox → Settings → Access Keys |
| `MIDTRANS_BASE_URL` | `https://app.sandbox.midtrans.com` |
| `PAYMENT_EXPIRY_MINUTES` | `15` |

Dashboard Midtrans Sandbox → pengaturan **Payment Notification URL**: `https://<railway>/api/payments/midtrans/notification`. Tanpa ini pembayaran tetap terdeteksi lewat cek status otomatis dari frontend, hanya sedikit lebih lambat.

## Uji alur lengkap setelah deploy

| Langkah | Akun (sandi `12345678`) | Hasil yang diharapkan |
| --- | --- | --- |
| 1. Reservasi | `ghefa@gmail.com` | Pilih makanan → porsi → centang aturan → **Bayar Rp2.000** → popup Midtrans |
| 2. Bayar (sandbox) | — | Pilih **Kartu kredit**: `4811 1111 1111 1114`, CVV `123`, bulan/tahun kedaluwarsa kapan saja di masa depan, OTP `112233` |
| 3. Voucher | pembeli | Voucher `NWT-...` + QR muncul, tersimpan di **Voucher Saya** |
| 4. Validasi | `bahari@merchant.com` (bila makanan dari Warteg Bahari) | **Validasi Voucher** → masukkan kode → **Konfirmasi pickup** |
| 5. Rating | pembeli | **Riwayat** → **Beri rating** |
| 6. Monitoring | `ghefa@admin.com` (tambahkan `#admin` di URL halaman login) | Transaksi selesai dan log aktivitas tampil di dashboard |

Listing hanya tayang mulai 2 jam sebelum jam tutup merchant (data awal: tutup 20.30–22.00, jadi tayang mulai sekitar 18.30). Untuk demo di luar jam itu, set `DEV_TOOLS=1`, deploy ulang, lalu atur jam di panel kiri bawah (misalnya 19.45). Kembalikan ke `0` setelah demo.

Mengembalikan data ke kondisi awal: dengan `DEV_TOOLS=1`, klik **Reset data** di panel jam.

## Masalah umum

| Gejala | Penyebab / solusi |
| --- | --- |
| "Pembayaran belum aktif: kunci Midtrans belum diisi" | `MIDTRANS_SERVER_KEY`/`MIDTRANS_CLIENT_KEY` kosong di Railway |
| Popup Midtrans tidak muncul | Pemblokir pop-up/iklan di browser; halaman bayar dibuka di tab baru sebagai cadangan |
| Sudah bayar tapi voucher belum muncul | Klik **Saya sudah bayar, cek status**; pastikan memakai kunci **Sandbox** |
| Situs tetap "mode demo lokal" | `RAILWAY_API` di `frontend/js/env.js` salah, atau `CORS_ORIGIN` tidak sama persis dengan URL Netlify |
| Deploy Railway gagal `JWT_SECRET wajib diisi` | Isi `JWT_SECRET` minimal 16 karakter |
| Deploy Railway gagal koneksi database | Nama service di `${{MySQL...}}` harus sama dengan nama service MySQL |
