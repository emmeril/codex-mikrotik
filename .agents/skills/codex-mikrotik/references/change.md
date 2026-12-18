# Preview, eksekusi dan pemulihan

## R-12 · Pastikan operasi sesuai permintaan

- “Cek”, “audit” dan “sudah saya kembalikan, tolong cek” berarti baca saja. “Siapkan preview” berhenti setelah validasi. Untuk rekomendasi atau optimasi, selesaikan [audit A–Z](audit.md).
- Untuk instruksi perubahan spesifik, baca ulang identitas, kondisi awal, referensi dan [pemilik otomatisasi](automation.md). Periksa dampak ke jalur manajemen, pelanggan dan jalur balik. Catat nilai awal setiap properti yang akan berubah serta cara memulihkannya.
- Untuk selain add, cocokkan satu `.id` aktual dengan atribut target. Untuk add, periksa duplikasi dan referensi. Hentikan jika sasaran ambigu, dinamis, invalid, terpotong atau terblokir. Jangan menambah duplikat atau menonaktifkan penulis lain sebagai jalan pintas.
- Gunakan `mikrotik_validate_config` untuk preview bila tersedia. Bedakan penolakan dari peringatan. Selidiki konflik material dan akses yang belum jelas sebelum menulis. Jangan melewati penolakan atau menjadikan export sebagai prasyarat.

## R-13 · Patuhi jalur persetujuan

| Jalur | Tindakan |
| --- | --- |
| Codex CLI lokal | Instruksi eksplisit yang jelas cukup untuk operasi tersebut. Gunakan `mikrotik_execute` dengan command, attributes dan `confirm=true`. Biarkan preflight API dan pembacaan balik berjalan. Jangan meminta fingerprint atau konfirmasi ulang. |
| Telegram | Pertahankan pemeriksaan identitas chat dan konfirmasi satu operasi per preview. Jika bukti berubah, buat preview baru. |
| Jalur lain | Ikuti skema dan izin yang tersedia pada jalur itu. Jangan memindahkan persetujuan antarjalur. |

## R-14 · Verifikasi dampak

Beberapa operasi tidak atomik. Periksa hasil tiap langkah sebelum melanjutkan. Jika timeout setelah pengiriman, baca ulang target sebelum mempertimbangkan pengulangan. Jika hasil menyimpang, hentikan langkah lanjutan, laporkan bagian yang sudah berubah dan lakukan pemulihan hanya dalam ruang lingkup izin.

Pisahkan status permintaan, nilai yang terbaca kembali, fungsi layanan dan kondisi setelah siklus otomatisasi. Sebutkan pengujian yang masih tertunda.

Contoh simulasi untuk perubahan tipe simple queue dengan limit tetap. Cocokkan target, parent, urutan, tipe upload/download dan max-limit sebelum serta sesudah. Pemulihan memakai pasangan tipe yang tercatat sebelumnya. Jangan menebak nilai default.
