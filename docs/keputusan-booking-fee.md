# Keputusan: Booking Fee saat Pembeli Tidak Datang (No-show)

| | |
| --- | --- |
| Tanggal keputusan | 15 Desember 2026 |
| Diputuskan oleh | Ghefari Marva Raka Putra (Project Manager) bersama tim |
| Latar belakang | Masukan dosen saat UTS: pembeli yang sudah reservasi tetapi tidak datang merugikan penjual |
| Kartu Notion | Putuskan aturan booking fee saat no-show (US-11) |

## Keputusan

1. Booking fee Rp2.000 dibayar di muka lewat Midtrans dan **tidak dapat dikembalikan**.
2. Jika pembeli **tidak mengambil pesanan** sampai voucher kedaluwarsa (30 menit setelah pembayaran atau jam tutup merchant, mana yang lebih dulu) atau sampai reset pukul 00.00, **booking fee hangus dan menjadi pendapatan platform (admin ngeWARteg)**. Porsi dikembalikan ke stok merchant agar dapat dijual kembali.
3. Jika pickup **berhasil**, booking fee adalah bagian dari harga makanan (pembeli hanya membayar sisa harga di merchant), sehingga platform **meneruskan** booking fee tersebut ke merchant.

## Alasan

- Booking fee menjadi komitmen pembeli sehingga mengurangi reservasi iseng.
- Merchant tidak dirugikan: porsi yang tidak diambil kembali ke stok, dan pada transaksi berhasil merchant tetap menerima harga penuh.
- Pendapatan dari fee hangus menutup biaya operasional platform (biaya transaksi Midtrans, server).

## Penerapan di sistem

| Bagian | Penerapan |
| --- | --- |
| Halaman pembayaran pembeli | Aturan ditampilkan dan wajib dicentang sebelum membayar |
| Scheduler | Voucher lewat batas: status `expired`, porsi kembali ke stok, aktivitas "booking fee hangus menjadi pendapatan platform" dicatat. Reset 00.00 mencatat jumlah fee yang hangus |
| Notifikasi | Pembeli diberi tahu fee hangus; merchant diberi tahu porsi kembali ke stok |
| Dashboard admin | Kartu "Booking fee": pendapatan platform (fee hangus), diteruskan ke merchant (pickup selesai), masih ditahan (voucher aktif), serta rincian titipan per merchant |
| API | `GET /api/admin/finance` |
| Pengujian | `tests/orders.test.js` (keuangan booking fee) dan koleksi Postman |

## Batasan

Penerusan dana ke merchant (payout) dan pencairan pendapatan platform belum diotomatisasi; dashboard admin menyediakan angka yang harus ditransfer. Dalam mode Midtrans Sandbox tidak ada uang sungguhan.
