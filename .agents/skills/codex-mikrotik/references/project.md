# Pengembangan proyek

## R-15 · Telusuri perilaku sampai ke tes

1. Bedakan file skill Codex dari panduan runtime. Untuk perubahan instruksi bersama MCP dan Telegram, periksa [network-engineer.ts](../../../../src/network-engineer.ts) dan [panduan jaringan](../../../../docs/network-engineering.md). Untuk nama, parameter dan izin tool, ikuti [pendaftaran MCP](../../../../src/mcp-server.ts) sampai implementasi dan tesnya.
2. Pertahankan validasi input, batas baca, monitor sekali, ping terbatas dan persetujuan per jalur. Pisahkan diagnostik dari query generik. Uji penolakan dan respons parsial selain alur sukses. Gunakan router tiruan dan tes integrasi MCP untuk penemuan tool dan skema.
3. Tulis komentar hanya untuk alasan yang sulit disimpulkan dari kode. Untuk pesan operator, jelaskan operasi, hasil dan tindakan berikutnya tanpa data sensitif. Tinjau tampilan dan aksesibilitas hanya bila UI berubah.
4. Di root repo pada Node 20+, jalankan `npm run typecheck`, `npm test` dan `npm run build`. Laporkan kegagalan dan pemeriksaan yang tidak berjalan. Build tidak mengaktifkan proses produksi. Jangan restart atau deploy tanpa permintaan. Untuk perubahan skill saja, jelaskan bahwa proses MCP dan Telegram tidak memuat Markdown ini secara otomatis.
