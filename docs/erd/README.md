# ERD ngeWARteg (T-01: Penyelarasan ERD dengan schema.sql)

![ERD ngeWARteg](erd.png)

ERD ini **dibuat otomatis dari `database/schema.sql`**, skema yang benar-benar dipakai aplikasi. Tabel, kolom, tipe data, PK/FK/UK, kolom boleh NULL, dan kardinalitas relasi dibaca langsung dari skema, sehingga ERD tidak dapat lagi berbeda dari kode.

| Berkas | Isi |
| --- | --- |
| `erd.png` | Gambar untuk laporan dan presentasi (4220 × 2360 px) |
| `erd.svg` | Versi vektor (tajam di segala ukuran) |
| `generate_erd.py` | Pembuat ERD dari `schema.sql` |

```bash
python3 docs/erd/generate_erd.py           # buat ulang setelah schema.sql berubah
python3 docs/erd/generate_erd.py --check   # dijalankan CI: gagal bila ERD tertinggal dari schema.sql
```

## Ringkasan ERD terkini

11 tabel dan 11 relasi.

| Relasi | Kardinalitas | Keterangan |
| --- | --- | --- |
| users – merchants | 1 : 0..1 | Satu akun pemilik paling banyak satu usaha (`merchants.user_id` unik) |
| merchants – listings | 1 : N | Merchant menjual banyak listing |
| listings – listing_images | 1 : 0..1 | Foto makanan opsional, disimpan terpisah agar query listing ringan |
| users – reservations | 1 : N | Pembeli membuat banyak reservasi |
| listings – reservations | 1 : N | Listing dipesan banyak reservasi |
| reservations – vouchers | 1 : 0..1 | Voucher terbit hanya setelah booking fee lunas |
| vouchers – transactions | 1 : 0..1 | Status pickup: `reserved`, `completed`, `expired` |
| transactions – ratings | 1 : 0..1 | Satu rating per transaksi selesai |
| users – ratings | 1 : N | Pembeli memberikan rating |
| merchants – ratings | 1 : N | Merchant menerima rating |
| users – activity_logs | 0..1 : N | Referensi logis (`actor_id` NULL untuk aksi sistem/scheduler) |

`scheduler_logs` dan `app_meta` adalah tabel sistem scheduler (log setiap putaran diskon dan tanggal reset terakhir) tanpa relasi.

## Perubahan dari ERD rancangan (Laporan UTS, Gambar ERD)

| Tabel | ERD rancangan | ERD terkini (= schema.sql) | Alasan |
| --- | --- | --- | --- |
| users | role `user`; `password`, `phone`, `address`, `profile_image` | role `consumer`; `password_hash`; `area` | Nama peran mengikuti kode; kata sandi disimpan sebagai hash bcrypt; telepon/foto profil di luar cakupan MVP |
| merchants | `description`, `logo`, `phone`, `is_verified`, `is_active`, `latitude/longitude` | `submitted_address`, `verified_address`, `address_status`, `map_checked`, `status` (review/active/rejected), `lat/lng`; `user_id` unik | Alur verifikasi alamat lewat Google Maps oleh admin (masukan dosen) |
| listings | `description`, `category`, `original_price`, `image_url` | `note`, `emoji`, `normal_price`, `initial_stock`, `close_time`, `state`, `discount_pct`, `discount_price`, `image_updated_at` | Diskon otomatis berdasar sisa waktu tutup; stok direset harian; foto dipindah ke `listing_images` |
| reservations | `voucher_code`, `quantity`, `total_price`, `status`, `reserved_at`, `pickup_time` | `qty`, `unit_price`, `normal_price`, `total_amount`, `remaining_amount`, `payment_status`, kolom pembayaran Midtrans, `paid_at`, `stock_released_at` | Reservasi sekaligus mencatat pembayaran booking fee; kode voucher dipindah ke `vouchers` |
| vouchers | `qr_code`, `expired_at`, `used_at`, status `unused` | `qr_payload`, `valid_until`, status `active/used/expired`; `reservation_id` unik | Satu voucher per reservasi; waktu pakai dicatat di `transactions.completed_at` |
| transactions | Pembayaran (`reservation_id`, `amount`, `payment_method`, `payment_status`) | Status pickup per voucher (`voucher_id`, `status`, `completed_at`) | Data pembayaran sudah ada di `reservations`; `transactions` mencatat hasil pickup (selesai/hangus) |
| ratings | `listing_id`, `rating`, `comment` | `transaction_id` (unik), `merchant_id`, `score`, `feedback` | Rating hanya untuk transaksi selesai, satu kali |
| voucher_validation_logs | Ada | Dihapus | Hasil validasi tercatat di `transactions` dan `activity_logs` |
| activity_logs | `user_id`, `description` | `actor_id` (boleh NULL), `action` | Aksi scheduler tidak punya pelaku pengguna |
| listing_images, scheduler_logs, app_meta | Tidak ada | Ditambahkan | Foto makanan, log scheduler (NFR keandalan), tanggal reset harian |
