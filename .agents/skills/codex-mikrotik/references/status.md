# Pengukuran terarah

Setelah R-01, temukan nama interface, server atau sesi dari hasil aktual. Petakan port fisik ke VLAN, bridge dan WAN logis. Gunakan `mikrotik_guide` sesuai topik dan [panduan diagnosis](../../../../docs/network-engineering.md).

## R-06 · Pilih sumber sesuai pertanyaan

| Pertanyaan | Pemeriksaan | Batas kesimpulan |
| --- | --- | --- |
| Port tersambung pada rate berapa? | `mikrotik_ethernet_monitor` dengan `interfaces` berisi nama port aktual. Baca status, `negotiated_rate` dan `negotiated_full_duplex` dari monitor sekali (`once`). | Jika null atau gagal, tulis “belum terverifikasi”. Jangan mengganti dengan speed atau duplex konfigurasi. |
| Trafik saat ini? | `mikrotik_traffic`, RX masuk dan TX keluar dari sisi router dalam bit/s. Sebutkan interface dan waktu. | Counter byte kumulatif, kapasitas paket ISP dan throughput internet memerlukan bukti berbeda. Jangan jumlahkan port dengan VLAN yang membawa paket sama. |
| Berapa pengguna Hotspot? | Baca `/ip/hotspot/active/print` sesuai server. Hitung sesi dan nama pengguna unik secara terpisah bila tersedia. | Jangan gunakan jumlah lease. Satu akun bisa memiliki beberapa sesi. Jangan tampilkan daftar identitas untuk pertanyaan jumlah. |
| Tujuan tercapai via ISP2? | Periksa route tujuan, tabel, rule, mark, egress dan jalur balik. Gunakan `mikrotik_ping` sebanyak 1–10 paket sesuai versi. | `src_address` saja tidak memastikan jalur. Ping router tidak menguji forwarding, NAT atau aplikasi klien. |

## R-07 · Periksa kelengkapan

Gunakan `mikrotik_query` hanya dengan `/print` atau `/getall`, filter server, `proplist` minimal dan limit wajar. Hindari dump log, conntrack dan tabel route besar. Catat waktu, cakupan dan satuan. Bedakan hasil kosong sesuai filter, hasil terpotong, timeout, izin ditolak dan menu yang tidak tersedia. Bila batas efektif atau kelengkapan meragukan, sebut jumlah baris yang terlihat saja.

Contoh simulasi jika monitor gagal tetapi konfigurasi menunjukkan 1 Gbps

> Rate aktual ether1 belum terverifikasi karena monitor timeout. Angka 1 Gbps berasal dari konfigurasi port.
