# Implementasi Minggu 8 – Reservasi dan Booking Fee

## Keputusan bisnis
Booking fee Rp2.000 adalah bagian dari harga makanan setelah diskon, bukan biaya tambahan.
Contoh: total makanan Rp16.000, booking fee online Rp2.000, pelunasan di merchant Rp14.000.

## Endpoint yang ditambahkan
- `POST /api/reservations` (consumer): membuat reservasi, menahan stok dengan transaksi DB dan meminta Snap transaction untuk booking fee.
- `GET /api/reservations` (consumer): daftar reservasi milik pembeli.
- `GET /api/reservations/:id` (consumer): detail reservasi milik pembeli.
- `POST /api/payments/midtrans/notification` (server-to-server): verifikasi signature Midtrans, mengubah status pembayaran, menerbitkan kode voucher + QR payload setelah settlement.

## Aturan stok dan pembayaran
- Stok dikunci dengan `SELECT ... FOR UPDATE` dan dikurangi atomik ketika reservasi dibuat.
- Jika Snap gagal dibuat, notifikasi pembayaran gagal/batal, atau waktu pembayaran habis, stok dilepaskan kembali satu kali.
- Booking fee selalu Rp2.000 dan `remaining_amount = total_amount - booking_fee`.
- Voucher baru dibuat setelah status pembayaran settlement/capture yang diterima.
- Scheduler mengecek reservasi pending yang melewati `PAYMENT_EXPIRY_MINUTES`.

## Setup
1. Backup database.
2. Jika database sudah ada, jalankan satu kali `database/migrations/001_reservations_payment.sql`.
3. Isi `MIDTRANS_SERVER_KEY` dan `MIDTRANS_CLIENT_KEY` pada `backend/.env` dari akun Midtrans Sandbox.
4. Pastikan `MIDTRANS_BASE_URL=https://app.sandbox.midtrans.com`.
5. Jalankan backend dan tes endpoint menggunakan token akun consumer.

Database baru dapat dibuat dengan `npm run db:setup` memakai `database/schema.sql` terbaru.

## Batas implementasi saat ini
- Frontend checkout/voucher belum dihubungkan ke endpoint backend baru; tampilan reservasi lama masih menggunakan state demo lokal.
- Perlu konfigurasi kredensial Sandbox dan pengujian webhook nyata dari dashboard Midtrans.
- Perlu pengujian integrasi terhadap MySQL aktif sebelum fitur dinyatakan valid.
- Validasi voucher oleh merchant dan penyelesaian transaksi di lokasi belum termasuk modul ini.
