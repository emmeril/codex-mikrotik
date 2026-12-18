# Audit A–Z

## R-08 · Susun daftar bukti dari API

1. Setelah R-01, baca clock, zona waktu dan package. Panggil `mikrotik_guide` untuk `full_audit` dan `automation`. Cocokkan perilaku spesifik versi dengan manual resmi MikroTik. `mikrotik_knowledge` hanya indeks lokal.
2. Mulai `mikrotik_full_audit` dengan `{"domain":"system"}`. Simpan `audit_id`, lalu baca setiap domain lain dalam `coverage` satu per satu dengan ID sama. Sertakan [otomatisasi](automation.md). Jika ID kedaluwarsa, mulai rangkaian baru. Pembacaan langsung tetap berguna ketika snapshot gagal.
3. Jalankan `mikrotik_audit_verify`, `mikrotik_topology` dan `mikrotik_dependency_map` dengan ID itu. Lengkapi celah lewat [pengukuran terarah](status.md). Ikuti [batas mesin audit](../../../../docs/audit-engine.md). VERIFIED pada proyeksi hanya mencakup field yang dibaca. Jangan menafsirkan BLOCKED sebagai bukti menu tidak didukung.
4. Cocokkan daftar berikut dengan fitur perangkat. Perluas ke paket lain yang terdeteksi, termasuk MPLS, multicast, container atau IoT.

| Kelompok | Bukti yang harus diperiksa bila berlaku |
| --- | --- |
| Sistem | Resource, health, package, waktu, log, monitoring, layanan manajemen, AAA |
| Link | Interface fisik/logis, list/member, switch, bridge, VLAN, STP, bonding, Wi-Fi, CAPsMAN, LTE |
| Alamat | IPv4/IPv6, pool, ARP, ND, DHCP client/server, DNS |
| Jalur | Route, tabel, rule, VRF, routing dinamis, VPN, tunnel, IPsec |
| Kebijakan | Urutan raw, mangle, filter, NAT, address-list, conntrack, FastTrack |
| Pelanggan | Hotspot, PPP, PPPoE, RADIUS, simple queue, tree, type, parent, mark |
| Otomatisasi | Pemicu internal, objek dinamis, script bertingkat dan pengendali luar |

## R-09 · Uji penyebab

Ikuti satu aliran terdampak dari klien ke tujuan dan kembali. Periksa link, bridge/VLAN, alamat atau sesi, routing, firewall/NAT, DNS dan aplikasi. Cocokkan urutan rule, referensi list dan mark dengan perubahan counter pada waktu yang relevan. Pisahkan running, DHCP bound, route aktif, autentikasi dan akses internet klien.

Untuk tiap dugaan, cari observasi yang dapat membantahnya. Contoh untuk WAN DHCP dengan PCC, periksa link, hook, status bound, gateway dan route sebelum menilai pembagian trafik. Bandingkan dua snapshot router sama dengan `mikrotik_config_diff` hanya pada proyeksi terverifikasi yang sama. Baca ulang objek yang berubah selama audit.

Catat per domain waktu, command/filter, objek, field, batas hasil dan status. Gunakan VERIFIED, PARTIAL, BLOCKED, NOT SUPPORTED (bukti versi/menu) atau N/A (alasan). Klaim lengkap hanya jika semua domain berlaku dan dependensi terkait terverifikasi. Jika ada celah material, berikan temuan lokal, dugaan bersyarat dan pemeriksaan pembeda berikutnya. Tahan kesimpulan final serta konfigurasi siap terapkan.
