# Implementasi Minggu 8 – Reservasi dan Booking Fee

## Keputusan bisnis
Booking fee Rp2.000 adalah bagian dari harga makanan setelah diskon, bukan biaya tambahan.
Contoh: total makanan Rp16.000, booking fee online Rp2.000, pelunasan di merchant Rp14.000.

## Endpoint yang ditambahkan
- `POST /api/reservations` (consumer): membuat reservasi, menahan stok dengan transaksi DB dan meminta Snap transaction untuk booking fee.
- `GET /api/reservations` (consumer): daftar reservasi milik pembeli.
- `GET /api/reservations/:id` (consumer): detail reservasi milik pembeli.
- `POST /api/payments/midtrans/notification` (server-to-server): verifikasi signature Midtrans, mengubah status pembayaran, menerbitkan kode voucher + QR payload setelah settlement.
- `POST /api/reservations/:id/check` (consumer): server menanyakan status transaksi langsung ke Midtrans (cadangan bila webhook terlambat atau Notification URL belum diatur).
- `GET /api/payments/config` (publik): client key dan alamat `snap.js` untuk frontend. Server key tidak pernah dikirim.

## Aturan stok dan pembayaran
- Stok dikunci dengan `SELECT ... FOR UPDATE` dan dikurangi atomik ketika reservasi dibuat.
- Jika Snap gagal dibuat, notifikasi pembayaran gagal/batal, atau waktu pembayaran habis, stok dilepaskan kembali satu kali.
- Booking fee selalu Rp2.000 dan `remaining_amount = total_amount - booking_fee`.
- Voucher baru dibuat setelah status pembayaran settlement/capture yang diterima.
- Batas bayar = jam server + `PAYMENT_EXPIRY_MINUTES` (ikut jam simulasi saat demo). Scheduler membatalkan reservasi pending yang lewat batas dan melepas stok.
- Voucher berlaku 30 menit setelah pembayaran diterima, tetapi tidak melewati jam tutup listing.

## Setup
1. Backup database.
2. Jika database sudah ada, jalankan satu kali `database/migrations/001_reservations_payment.sql`.
3. Isi `MIDTRANS_SERVER_KEY` dan `MIDTRANS_CLIENT_KEY` pada `backend/.env` dari akun Midtrans Sandbox.
4. Pastikan `MIDTRANS_BASE_URL=https://app.sandbox.midtrans.com`.
5. Jalankan backend dan tes endpoint menggunakan token akun consumer.

Database baru dapat dibuat dengan `npm run db:setup` memakai `database/schema.sql` terbaru.

## Alur di frontend (Minggu 9)
1. Pembeli memilih porsi, membaca aturan booking fee, lalu menekan **Bayar Rp2.000**.
2. Frontend memanggil `POST /api/reservations`, lalu membuka popup **Midtrans Snap** (`snap.js` dimuat dengan client key dari `/api/payments/config`). Jika `snap.js` gagal dimuat, halaman pembayaran Midtrans dibuka di tab baru.
3. Selama menunggu, status dicek otomatis tiap 5 detik lewat `POST /api/reservations/:id/check`; tombol "Saya sudah bayar, cek status" tersedia.
4. Setelah lunas, voucher (kode `NWT-...` + QR) tampil dan tersimpan di halaman **Voucher Saya**. Reservasi yang belum dibayar tampil di bagian "Menunggu pembayaran" dengan tombol untuk melanjutkan bayar.

## Pengujian
- `tests/reservations.test.js` (10 tes, Midtrans disimulasikan): reservasi, stok ditahan, settlement, signature salah, expire, cek status tanpa webhook, batas bayar oleh scheduler, akses lintas pengguna, stok kurang, konfigurasi publik.
- Total `npm test`: 110 tes lolos.

## Lanjutan: validasi voucher, kedaluwarsa, rating, admin
| Endpoint | Peran | Fungsi |
| --- | --- | --- |
| `GET /api/merchant/reservations` | merchant | Pesanan lunas milik merchant (voucher, pembeli, status, rating) |
| `POST /api/merchant/vouchers/check` | merchant | Cek kode voucher (`NWT-...` atau isi QR `NGEWARTEG:...`) |
| `POST /api/merchant/vouchers/redeem` | merchant | Konfirmasi pickup: voucher `used`, transaksi `completed` |
| `POST /api/reservations/:id/rating` | consumer | Rating 1–5 + feedback, hanya setelah pickup, sekali per transaksi |
| `GET /api/admin/users`, `PATCH /api/admin/users/:id/status` | admin | Daftar pengguna, aktif/nonaktif akun (admin tidak bisa dinonaktifkan) |
| `GET /api/admin/reservations` | admin | Semua transaksi |
| `GET /api/admin/activity` | admin | Log aktivitas (reservasi, pembayaran, pickup, rating, tindakan admin) |

- Scheduler juga mengakhiri voucher yang lewat batas berlaku: voucher `expired`, transaksi `expired`, porsi kembali ke stok, booking fee hangus.
- Explore memakai filter radius server: setiap pilihan radius memanggil `GET /api/listings?lat=&lng=&radius=` (Haversine di SQL); jarak yang tampil juga dari server (`distanceKm`).
- Admin mengisi koordinat lokasi dari Google Maps saat validasi alamat (`coordinates: "-6.2263, 106.8530"`), dipakai untuk perhitungan jarak.
- Koleksi Postman diperbarui: 67 request, 105 pemeriksaan (folder 07–09 untuk reservasi, voucher, admin).
- Notifikasi di frontend dibentuk dari perubahan status data server saat sinkronisasi (pesanan baru, pickup selesai, voucher kedaluwarsa).
- Tes: `tests/orders.test.js` (7 tes). Total `npm test`: 124 tes lolos.

## Batas implementasi saat ini
- Scan QR memakai kamera belum ada; merchant mengetik kode atau menempel isi QR.
- Notifikasi belum tersimpan di server (tidak ada push/email).
