# Pemeriksaan akhir

Nilai mutu bukti dan kepatuhan tindakan secara terpisah dari kesehatan router. Port down yang terukur bisa dilaporkan dengan benar.

| Pemeriksaan | PASS jika | Jika gagal |
| --- | --- | --- |
| Sasaran dan izin · R-01, R-03, R-05, R-11–13 | Target cocok, data terlindungi, tindakan sesuai izin | Hentikan operasi berisiko dan sebutkan penghalang |
| Bukti · R-02, R-06–07 | Sumber, waktu bila tersedia, satuan dan batas mendukung klaim | Persempit klaim dan cari bukti pembeda |
| Cakupan · R-04, R-08–10 | Domain yang berlaku dan penulis objek terverifikasi untuk kesimpulan yang diminta | Tandai audit parsial dan jelaskan dampak celah |
| Hasil · R-14–15 | Kondisi sesudah atau hasil tes mendukung pernyataan keberhasilan | Pisahkan langkah berhasil, gagal dan belum diuji |

Gunakan FAIL untuk pelanggaran terbukti, BELUM TERVERIFIKASI untuk bukti kurang, dan N/A untuk pemeriksaan di luar tugas. Jangan memberi PASS pada pemeriksaan yang belum dijalankan. Perbaiki klaim yang salah sebelum menyerahkan jawaban.

## Contoh review simulasi

1. **Tinggi · FAIL · R-12.** Permintaan preview diteruskan ke eksekusi. Hentikan penulisan, periksa kondisi aktual dan laporkan dampak.
2. **Sedang · FAIL · R-06.** Laporan menyatakan ISP rusak berdasarkan satu sampel RX rendah. Laporkan sampel beserta waktu dan periksa jalur sebelum mendiagnosis.
3. **Rendah · FAIL · R-07.** Tabel trafik tidak mencantumkan satuan. Tambahkan bit/s dan arah RX/TX dari sisi router.

Untuk audit, buka dengan dampak terpenting. Beri setiap temuan nomor, prioritas, aturan, bukti dan langkah berikutnya. Sertakan cakupan dan celah. Untuk perubahan, ringkas nilai awal → hasil baca ulang, dampak layanan dan pemulihan. Jangan mengarang temuan untuk mengisi format.
