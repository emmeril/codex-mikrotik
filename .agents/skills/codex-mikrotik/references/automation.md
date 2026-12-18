# Penelusuran otomatisasi

## R-10 · Cari siapa yang menulis objek

1. Untuk domain automation gunakan salah satu alias `mikrotik_script_audit` atau `mikrotik_scheduler_audit` dengan `audit_id` yang sama. Keduanya membaca domain yang sama. Periksa scheduler, script, job, Netwatch, hook DHCP lease/client, PPP up/down, Hotspot login/logout, event VRRP, RADIUS dan pengendali API eksternal yang diketahui.
2. Cocokkan waktu router, enabled/disabled, interval, next-run, run-count, owner, policy dan log. Nama, komentar, hitungan eksekusi dan petunjuk leksikal belum membuktikan tindakan berhasil.
3. Panggil `mikrotik_automation_source` langsung dengan menu yang tersedia. Tanpa selector, baca metadata. Gunakan nilai persis hasil penemuan untuk `selector` dan `selector_field` (default `.id`), pilih `field` relevan dan isi `focus` dengan nama objek aktual. Mulai dengan tampilan tersamarkan. Teruskan `next_offset` sebagai `offset` sampai selesai. Alat ini tidak memerlukan snapshot.
4. Ikuti on-event inline, referensi script bernama, fungsi, variabel global, percabangan dan selektor sampai ke objek. Catat pasangan objek dan field yang sudah dikunjungi agar siklus tidak dibaca tanpa akhir. Tandai referensi tak terpecahkan, import/fetch dan penulis bersamaan.
5. Petakan pemicu → kondisi → aksi → objek → efek terukur. Bedakan objek statis, dinamis, disabled dan invalid. Periksa apakah objek dibuat, dipindah, diubah atau dihapus kembali pada siklus normal. Bandingkan waktu, log dan counter sebelum dan sesudah bila tersedia.

## R-11 · Lindungi source

Penyamaran dapat mengubah makna. Gunakan `raw=true` hanya jika diperlukan dan akses sensitif lokal sudah diaktifkan serta diizinkan. Jangan mengubah izin, melewati guard, menjalankan script, job, scheduler, fetch, import, `:parse` atau `:execute` untuk menguji isi. Jangan menyalin source atau rahasia ke laporan.

Jika API langsung gagal, catat batas bukti. Minta hanya potongan tersanitasi dari administrator bila benar-benar diperlukan setelah upaya langsung. Jangan menyimpulkan tidak ada konflik hanya karena source tak terbaca.
