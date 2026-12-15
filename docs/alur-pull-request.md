# Alur Kerja Git: Branch Protection dan Pull Request

Branch `main` adalah kode yang **langsung dideploy** ke Railway (backend) dan Netlify (frontend). Karena itu `main` dilindungi: perubahan hanya masuk lewat **pull request (PR)** yang sudah lolos CI dan disetujui minimal satu anggota lain.

## Alur untuk setiap anggota

```bash
git checkout main && git pull                 # 1. mulai dari main terbaru
git checkout -b fitur/validasi-voucher        # 2. buat branch sesuai kartu Notion
# ... ubah kode, jalankan tes ...
cd backend && npm test && cd ..               # 3. pastikan tes lolos di lokal
git add . && git commit -m "Validasi voucher oleh merchant"
git push -u origin fitur/validasi-voucher     # 4. push branch
```

5. Buka GitHub, klik **Compare & pull request**, isi template (ringkasan, cara menguji, checklist).
6. Pilih **Reviewers**: minimal satu anggota lain.
7. Tunggu semua pemeriksaan CI hijau. Reviewer mencoba perubahan, memberi komentar atau **Approve**.
8. Setelah disetujui, klik **Squash and merge**, lalu **Delete branch**. Railway dan Netlify otomatis deploy.
9. Di Notion: centang **Review** dan pindahkan kartu ke **Done**.

### Penamaan branch

| Awalan | Dipakai untuk | Contoh |
| --- | --- | --- |
| `fitur/` | Fitur baru | `fitur/foto-makanan` |
| `perbaikan/` | Perbaikan bug | `perbaikan/voucher-ganda` |
| `dok/` | Dokumentasi, diagram, laporan | `dok/erd-t01` |
| `devops/` | CI, Docker, deploy | `devops/railway-config` |

### Pembagian reviewer (saran)

| Area | Penulis | Reviewer |
| --- | --- | --- |
| Backend inti, database | Otto | Rio |
| Backend transaksi, DevOps | Rio | Otto |
| Frontend pembeli | Rafli | Andrew |
| Frontend merchant/admin, QA | Andrew | Rafli |
| Dokumen, diagram | Ghefa | siapa pun |

## Pemeriksaan CI yang diwajibkan

| Nama pemeriksaan (job) | Isi |
| --- | --- |
| Tes otomatis backend (Node 18) | `npm test` dengan MySQL 8 |
| Tes otomatis backend (Node 20) | `npm test` dengan MySQL 8 |
| Uji API (koleksi Postman via Newman) | koleksi Postman terhadap API yang berjalan |
| Build image Docker backend | `docker build` (image yang sama dengan Railway) |
| ERD sesuai schema.sql | ERD tidak tertinggal dari skema |

## Cara mengaktifkan branch protection (dilakukan pemilik repo, sekali)

> Catatan: proteksi branch tersedia untuk repo **publik** pada akun gratis. Untuk repo **privat** dibutuhkan GitHub Pro/Team; mahasiswa bisa memperolehnya gratis lewat **GitHub Student Developer Pack** (education.github.com).

1. Pastikan semua anggota sudah menerima undangan **Collaborator** (Settings → Collaborators).
2. Pastikan CI sudah pernah berjalan minimal sekali (tab **Actions**), agar nama pemeriksaan muncul di daftar.
3. Buka **Settings → Branches → Add branch protection rule** (atau **Add classic branch protection rule**).
4. **Branch name pattern:** `main`
5. Centang:
   - **Require a pull request before merging**
     - **Require approvals:** `1`
     - **Dismiss stale pull request approvals when new commits are pushed**
   - **Require status checks to pass before merging**
     - **Require branches to be up to date before merging**
     - Cari dan tambahkan kelima pemeriksaan pada tabel di atas
   - **Require conversation resolution before merging**
   - **Do not allow bypassing the above settings** (berlaku juga untuk admin/pemilik)
6. Biarkan **Allow force pushes** dan **Allow deletions** tidak dicentang.
7. Klik **Create** / **Save changes**.
8. (Opsional) **Settings → General → Pull Requests:** centang hanya **Allow squash merging** dan **Automatically delete head branches**.

### Cara membuktikan proteksi aktif (untuk laporan/demo)

1. Coba `git push origin main` langsung dari laptop: GitHub menolak dengan pesan *protected branch*.
2. Buka PR yang CI-nya masih berjalan atau belum disetujui: tombol **Merge** terkunci.
3. Tangkap layar halaman pengaturan rule dan PR yang sudah disetujui sebagai bukti di kartu Notion.
