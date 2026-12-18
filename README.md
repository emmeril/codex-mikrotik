# Codex CLI untuk MikroTik RouterOS 6 dan 7

MCP server lokal agar Codex CLI dapat membaca status dan, jika diaktifkan secara eksplisit, mengubah konfigurasi MikroTik. Koneksi memakai protokol RouterOS API native sehingga satu implementasi bekerja di RouterOS 6 dan 7.

Untuk Codex CLI di repo ini, gunakan [skill codex-mikrotik](.agents/skills/codex-mikrotik/SKILL.md) untuk memilih panduan pengukuran, audit A–Z, otomatisasi, perubahan router atau pengembangan. Panduan runtime MCP dan Telegram tetap berada di [network-engineer.ts](src/network-engineer.ts).

Fitur utama:

- RouterOS API port 8728 dan API SSL port 8729
- login plaintext untuk ROS 6.43+ dan ROS 7
- fallback challenge-response untuk ROS sebelum 6.43
- tool siap pakai untuk resource router, interface, IP, route, ARP, DHCP lease, firewall, neighbor, DNS cache, dan log
- query `/print` atau `/getall` untuk menu RouterOS lain
- monitor rate link aktual, trafik RX/TX, dan ping terbatas tanpa mengubah konfigurasi
- panduan diagnosis routing, VLAN, firewall, DHCP/DNS, Hotspot/PPPoE, VPN, queue dan Wi-Fi melalui `mikrotik_guide`
- API-first audit langsung; export RSC melalui API hanya fitur opsional
- engine audit A–Z, analisis otomatisasi, peta dependency, topologi, perbandingan snapshot, dan validasi bukti
- operasi tulis mati secara default, dibatasi ke aksi yang diizinkan, dan wajib melewati audit gate
- path yang lazim berisi password, private key, atau secret diblokir secara default

## Persyaratan

- Node.js 20.6.0 atau lebih baru untuk menjalankan perintah dengan `--env-file`
- Codex CLI
- akses jaringan dari komputer ini ke router
- service `api` atau `api-ssl` aktif di MikroTik

## 1. Siapkan akun MikroTik

Jalankan di terminal MikroTik sebagai administrator. Ganti subnet dengan alamat komputer atau subnet manajemen yang benar.

```routeros
/user group add name=codex-read policy=api,read
/user add name=codex group=codex-read password="PASSWORD_KUAT"
/ip service set api disabled=no port=8728 address=192.168.88.0/24
```

Tool ping memerlukan policy RouterOS `test` selain `api,read`. Administrator dapat menambahkannya bila probe dibutuhkan. Policy `test` juga mencakup kemampuan lain di RouterOS; MCP tetap membatasi tool probe ke ping 1 sampai 10 paket. Jika izin ditolak, agent harus melaporkan keterbatasan itu. Lihat [policy user MikroTik](https://help.mikrotik.com/docs/spaces/ROS/pages/8978504/User).

Untuk penggunaan baca-tulis, buat group terpisah dan aktifkan hanya saat dibutuhkan. Gate tulis menggunakan API langsung tanpa file export. Contoh policy berikut hanya memerlukan API, read, write dan test; ftp hanya diperlukan bila sengaja mengaktifkan export file. Periksa izin yang diperlukan pada versi RouterOS Anda. [Panduan mode Export-First](docs/export-first.md)

```routeros
/user group add name=codex-write policy=api,read,write,test
/user set codex group=codex-write
```

API port 8728 tidak mengenkripsi password maupun data. Gunakan hanya pada LAN manajemen/VPN tepercaya. Untuk jaringan lain, konfigurasi sertifikat RouterOS lalu gunakan `api-ssl` port 8729 dan `MIKROTIK_TLS=true`.

## 2. Instal dan build

```bash
git clone git@github.com:emmeril/codex-mikrotik.git
cd codex-mikrotik
node --version
npm ci
npm run build
if [ ! -e .env ]; then
  cp .env.example .env
fi
chmod 600 .env
```

Edit `.env` menggunakan akun API yang sudah ada. Cukup enam parameter berikut; audit API dan analyzer otomatis aktif. Tidak perlu fingerprint atau akun tambahan.

```dotenv
MIKROTIK_HOST=192.168.88.1
MIKROTIK_PORT=8728
MIKROTIK_USERNAME=codex
MIKROTIK_PASSWORD=ganti-dengan-password-kuat
MIKROTIK_TLS=false
MIKROTIK_WRITE_ENABLED=true
```

Gunakan `MIKROTIK_WRITE_ENABLED=false` bila hanya ingin audit. Export file nonaktif secara default; audit dan perubahan tidak memerlukan file atau izin FTP untuk export. Generic sensitive read tetap nonaktif secara default.

## 3. Daftarkan ke Codex CLI

Jalankan dari direktori proyek. Simpan path absolut Node, `.env`, dan entrypoint agar Codex dapat menjalankan server dari direktori mana pun.

```bash
PROJECT_DIR="$(pwd)"
NODE_BIN="$(node -p 'process.execPath')"
"$NODE_BIN" --env-file=/dev/null --version && \
  codex mcp add mikrotik -- \
    "$NODE_BIN" --env-file="$PROJECT_DIR/.env" \
    "$PROJECT_DIR/dist/server.js"
```

Periksa konfigurasi MCP yang tersimpan.

```bash
codex mcp get mikrotik
codex mcp list
```

`get` menampilkan `enabled: true` dan `transport: stdio`. Di `list`, `Auth: Unsupported` adalah keluaran normal untuk server stdio ini. Kolom `Cwd` dan `Env` tampil sebagai `-` karena keduanya tidak disetel di Codex. Node memuat `.env` melalui argumennya.

Mulai sesi `codex` baru dan jalankan `/mcp` untuk memastikan tool seperti `mikrotik_inspect` dan `mikrotik_guide` muncul. Setelah itu, coba permintaan baca berikut untuk menguji koneksi router.

```text
Cek koneksi MikroTik dan tampilkan versi RouterOS.
Tampilkan interface yang running=false.
Periksa default route dan DHCP lease aktif.
Tampilkan rule firewall filter yang disabled.
```

Tool yang tersedia:

| Tool | Fungsi | Default |
| --- | --- | --- |
| `mikrotik_inspect` | Membaca kelompok data umum | Aktif |
| `mikrotik_query` | Menjalankan `/print` atau `/getall` | Aktif |
| `mikrotik_ethernet_monitor` | Rate link dan duplex aktual, monitor sekali jalan | Aktif |
| `mikrotik_traffic` | Sampel RX/TX bits/s per interface | Aktif |
| `mikrotik_ping` | Probe ICMP 1 sampai 10 paket dari router | Aktif |
| `mikrotik_guide` | Runbook diagnosis dengan sumber resmi MikroTik | Aktif |
| `mikrotik_full_audit` | Mengumpulkan bukti konfigurasi per domain | Aktif |
| `mikrotik_script_audit` | Analisis struktural script dan event hook | Aktif |
| `mikrotik_scheduler_audit` | Audit scheduler, Netwatch dan otomatisasi | Aktif |
| `mikrotik_automation_source` | Baca source/hook objek tertentu langsung lewat API tanpa snapshot | Aktif |
| `mikrotik_dependency_map` | Peta referensi konfigurasi dan petunjuk otomatisasi | Aktif |
| `mikrotik_topology` | Peta relasi topologi dari snapshot | Aktif |
| `mikrotik_config_diff` | Bandingkan proyeksi terverifikasi dari dua snapshot | Aktif |
| `mikrotik_knowledge` | Indeks runbook lokal dan rujukan resmi | Aktif |
| `mikrotik_validate_config` | Preflight perubahan berdasarkan data aktual | Aktif |
| `mikrotik_audit_verify` | Verifikasi cakupan bukti audit | Aktif |
| `mikrotik_export_config` | Capture root export melalui API dan parsing lokal | Opsional (nonaktif) |
| `mikrotik_parse_rsc` | Parse file offline yang dikonfigurasi administrator | Lokal |
| `mikrotik_config_context` | Inventaris menu export dan cakupan | Aktif |
| `mikrotik_config_search` | Cari proyeksi konfigurasi dan hook per menu | Aktif |
| `mikrotik_export_diff` | Bandingkan dua export router yang sama | Aktif |
| `mikrotik_refresh_context` | Ambil export baru | Opsional (nonaktif) |
| `mikrotik_audit_hybrid` | Gabungkan export dan audit API | Aktif |
| `mikrotik_execute` | `add`, `set`, `remove`, `enable`, `disable`, `move`, `reset-counters` | Nonaktif |

Alur diagnosis, contoh input tool, batas kesimpulan dan aktivasi dijelaskan dalam [panduan network engineering](docs/network-engineering.md). Rate Ethernet aktual berasal dari monitor, sedangkan `speed` pada hasil konfigurasi tidak membuktikan hasil negosiasi link.

## Mengaktifkan perubahan konfigurasi

Cukup set `MIKROTIK_WRITE_ENABLED=true` di .env. Tidak ada approval fingerprint atau menu tambahan. Gunakan akun API yang memiliki izin yang sesuai dan buka sesi Codex baru.

Instruksi perubahan eksplisit dari pengguna adalah persetujuan untuk perubahan tersebut. Codex memeriksa keadaan awal, dampak, scheduler/script dan dependency, lalu memanggil `mikrotik_execute` dengan `confirm=true`. Program memakai konteks export jika tersedia dan otomatis membaca ulang target serta dependency lewat API, lalu memeriksa hasil. Export gagal/parsial bukan penghalang global; lanjutkan bila bukti target dan dependency material cukup. Tool `mikrotik_validate_config` tetap tersedia untuk preview opsional; tidak wajib dipanggil dua kali. Permintaan audit atau rekomendasi tidak mengizinkan perubahan konfigurasi.

Contoh:

```text
Audit dan terapkan limit 5M/5M pada simple queue pelanggan X.
Pertahankan queue lain. Verifikasi hasil setelah perubahan.
```

Jika target ambigu, berisiko memutus akses, atau konflik otomatisasi material belum dipahami, selesaikan masalah tersebut sebelum menulis. Tool menolak target tidak valid/tidak terverifikasi dan aksi di luar katalog; gap dependency lain dilaporkan sebagai peringatan yang harus dinilai relevansinya. Peringatan otomatisasi bukan jaminan bahwa script aman; jangan mengabaikan konflik. Tidak perlu mengedit .env atau menyetujui fingerprint untuk setiap menu.

## Query lanjutan

`mikrotik_query` menerima sintaks query word RouterOS. Contoh input MCP:

```json
{
  "command": "/ip/firewall/nat/print",
  "queries": ["?disabled=false"],
  "proplist": [".id", "chain", "action", "comment"],
  "limit": 100
}
```

Hasil `mikrotik_query` dan `mikrotik_inspect` untuk target daftar menyertakan `count`, `effective_limit` dan `truncated`. `truncated=true` berarti client menerima baris tambahan di atas batas penyimpanan. Gunakan filter yang lebih sempit untuk memeriksa hasil tersebut.

Pembacaan menu sensitif seperti `/ppp/secret/print`, `/user/print`, `/certificate/print`, dan `/system/script/print` ditolak. Pertahankan `MIKROTIK_SENSITIVE_READ_ENABLED=false` untuk penggunaan normal. Untuk analisis struktur script gunakan pengaturan khusus analyzer di bagian audit, bukan membuka pembacaan mentah seluruh menu sensitif.

## API SSL dan sertifikat

Dengan CA internal:

```dotenv
MIKROTIK_TLS=true
MIKROTIK_PORT=8729
MIKROTIK_TLS_CA_FILE=/absolute/path/router-ca.pem
MIKROTIK_TLS_SERVER_NAME=router.example.net
MIKROTIK_TLS_REJECT_UNAUTHORIZED=true
```

Sertifikat self-signed dapat dipakai dengan `MIKROTIK_TLS_REJECT_UNAUTHORIZED=false`, tetapi koneksi menjadi rentan terhadap penyamaran router. Lebih baik percaya CA internal dan biarkan verifikasi aktif.

## Pengembangan

```bash
npm run typecheck
npm test
npm run build
```

Server memakai stdio untuk MCP. Jangan menulis log biasa ke stdout karena dapat merusak framing JSON-RPC; diagnostik server ditulis ke stderr.

Tes integrasi mencocokkan daftar tool di atas dengan discovery MCP dan menjalankan semua tool melalui stdio ke router tiruan. Tes memeriksa hasil pembacaan, probe, audit, preflight, eksekusi terkonfirmasi, serta siklus pembuatan dan penghapusan file export.

## Pemecahan masalah

- `connection refused`: pastikan service `api`/`api-ssl` aktif dan port benar.
- `timed out`: periksa firewall router, routing, dan field `address` pada `/ip service`.
- `cannot verify certificate`: isi CA file dan server name dengan benar; jangan langsung mematikan verifikasi pada jaringan publik.
- `not enough permissions`: periksa policy group user MikroTik.
- MCP tidak muncul: jalankan `npm run build`, cek `codex mcp get mikrotik`, lalu buka sesi Codex baru.

## Batasan

- Transport stdio tidak membuka port lokal dan tidak membutuhkan PM2.
- API lama memakai MD5 challenge hanya untuk kompatibilitas. Keamanan transport tetap bergantung pada LAN/VPN atau API SSL.
- Kompatibilitas login diuji otomatis dengan server tiruan. Uji terhadap perangkat fisik tetap diperlukan karena konfigurasi service, policy, dan TLS berbeda per router.

## Audit engine A–Z

Audit bukan sekadar membaca satu menu. AI harus mengumpulkan bukti dari seluruh domain yang berlaku, menelusuri otomatisasi dan dependency, lalu memvalidasi cakupan sebelum memberikan kesimpulan.

### Alur audit API-first

Default v0.3.1 tidak membuat file export. Audit dan perubahan menggunakan API langsung. Export RSC hanyalah fitur opsional untuk permintaan export eksplisit; tidak diperlukan untuk optimasi, diagnosis atau penulisan. Untuk menggunakannya, aktifkan kedua flag export sesuai [panduan opsional](docs/export-first.md). Jangan panggil export berulang bila gagal.

1. Mulai `mikrotik_full_audit` dengan `domain=system` untuk memverifikasi identitas dan versi router.
2. Gunakan `audit_id` yang sama untuk setiap domain pada daftar coverage, termasuk interface, switching, addressing, routing, firewall, queues, Hotspot/PPP, VPN, IPv6, management, wireless, fitur tambahan dan automation.
3. Gunakan `mikrotik_script_audit` atau `mikrotik_scheduler_audit` untuk menelusuri scheduler, script, Netwatch dan event hook.
4. Gunakan `mikrotik_audit_verify`, `mikrotik_dependency_map` dan bila diperlukan `mikrotik_topology` untuk mengetahui cakupan bukti dan hubungan antar konfigurasi.
5. Periksa data yang kurang melalui query terarah, monitor dan probe sesuai kebutuhan. Nyatakan audit parsial jika masih ada celah material.
6. Untuk instruksi perubahan yang jelas, `mikrotik_execute` otomatis memvalidasi dan menerapkan perubahan dalam lingkup instruksi. `mikrotik_validate_config` opsional untuk preview atau rekomendasi.

### Analisis otomatisasi

Analyzer khusus aktif secara default. Gunakan `mikrotik_automation_source` untuk membaca script/hook spesifik dengan selector aktual (.id/nama/interface/host), tanpa snapshot. Kosongkan selector untuk daftar metadata menu secara langsung. Default menghasilkan tampilan leksikal tersanitasi dengan `focus` untuk nama target yang sudah diketahui (misalnya LOCAL-ALL); ikuti `next_offset` dan script yang dipanggil. Bila `MIKROTIK_SENSITIVE_READ_ENABLED=true` sudah dikonfigurasi lokal, `raw=true` memungkinkan source lengkap per halaman; jangan tampilkan secret dalam laporan. Tool tidak menjalankan script. Jika snapshot gagal, lanjutkan query dan source langsung sebelum meminta salinan manual. Pembacaan source yang tidak lengkap atau konflik material harus ditindaklanjuti; keberadaan script saja bukan alasan meminta approval fingerprint. Tidak ada pengaturan manual fingerprint/menu. Generic sensitive read tetap nonaktif secara default.

### Contoh permintaan

```text
Audit konfigurasi MikroTik A-Z tanpa mengubah konfigurasi jaringan. Telusuri scheduler,
script, Netwatch, event hook, queue, firewall dan routing. Laporkan
bukti aktual, hubungan antar konfigurasi, cakupan yang belum diperiksa
dan rekomendasi bersyarat. Jangan ubah konfigurasi.
```

### Batasan bukti

Katalog audit mencakup banyak menu umum RouterOS 6/7, bukan seluruh fitur atau field. Status VERIFIED menunjukkan pembacaan proyeksi menu, bukan jaminan kesehatan sistem. Snapshot tidak atomik; hasil besar dapat terpotong. Analyzer script bersifat leksikal, bukan interpreter RouterOS. Knowledge base berupa indeks lokal dan rujukan resmi, bukan sinkronisasi dokumentasi live. Lihat [panduan audit engine](docs/audit-engine.md) untuk batas data, masa berlaku snapshot, analisis otomatisasi dan pengamanan penulisan.

## Upgrade instalasi

```bash
git pull --ff-only origin main
npm ci
npm run typecheck
npm test
npm run build
```

Tinjau perubahan `.env.example` dan tambahkan pengaturan yang diperlukan secara manual; jangan menimpa `.env` produksi. Tutup sesi Codex CLI yang lama lalu buka sesi baru dengan `codex` agar tool terbaru dimuat. Tidak diperlukan layanan MCP HTTP atau PM2.

Verifikasi versi build dan path MCP yang aktif:

```bash
node dist/server.js --version
codex mcp get mikrotik
```

Versi yang diharapkan: `codex-mikrotik 0.3.1 api-first`. Path yang terdaftar harus menuju dist/server.js dari checkout ini. Tutup seluruh sesi Codex lama sebelum membuka sesi baru. Pada .env lama, ubah MIKROTIK_EXPORT_ENABLED dan MIKROTIK_EXPORT_API_TEMP_FILES menjadi false atau hapus keduanya. Tidak perlu export, FTP, PM2 atau SSH untuk audit dan perubahan normal.
