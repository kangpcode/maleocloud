# MALEOCLOUD — MASTER ARCHITECTURE & DEVELOPMENT PROMPT

> **Platform Name:** MaleoCloud (Next-Generation Hosting Platform & Unified Control Panel)  
> **Creator & Principal Architect:** Kangpcode (Dhafa Nazula Permadi)  
> **Architecture Pattern:** Modular Monolith (Single Cohesive Core, Strict Domain Boundaries)  
> **Core Control Plane Stack:** Rust + TypeScript / JavaScript + Vue.js + Astro  
> **Primary Web Server:** Gungnir (`https://github.com/kangpcode/gungnir`)  
> **Upstream Foundation (Native Fork & Refactor):** OpenPanel (`https://github.com/stefanpejcic/openpanel`)  
> **First-Class Built-in Frameworks:** RuFast (`https://github.com/kangpcode/rufast`) & Papastro (`https://github.com/kangpcode/papastro`)  
> **UI/UX Direction:** Liquid Glass Design System — Dual-Mode Desktop Workspace & Mobile Native-Like Interface  
> **Brand Palette:** Maleo Blue (`#0B5ED7` / `#1D4ED8`), Pure White (`#FFFFFF` / `#F8FAFC`), Maleo Golden Yellow (`#F59E0B` / `#FACC15`)

---

## 0. SYSTEM ROLE & EXECUTION DIRECTIVE

Bertindaklah sebagai **Principal Cloud Systems Architect, Rust & TypeScript Lead Engineer, dan Senior Product Designer**. Tugas Anda adalah merancang dan membangun **MaleoCloud** dari nol hingga siap produksi (*production-ready*) berdasarkan spesifikasi menyeluruh pada dokumen ini.

### Aturan Mutlak Eksekusi
1. **100% Native Upstream Transformation:** Seluruh kapabilitas dan inspirasi arsitektur dari `https://github.com/stefanpejcic/openpanel` wajib di-refactor menjadi implementasi **native MaleoCloud**. Tidak boleh ada sisa branding upstream, skrip wrapper rapuh, atau dependensi panel pihak ketiga yang tidak terkendali.
2. **Zero Mock Data & Real State Only:** Setiap metrik, log, status container, invoice, shift, KPI, dan deployment wajib terhubung langsung ke database dan daemon sistem nyata. Dilarang membuat data dummy statis pada fitur produksi.
3. **Clean Professional Interface (No Emojis):** Seluruh antarmuka UI menggunakan ikon vektor SVG yang tajam dan konsisten (Lucide/Phosphor/Custom Maleo SVG). Dilarang menggunakan emoji di dalam komponen antarmuka.
4. **Security & Performance First:** Setiap endpoint terproteksi RBAC, validasi skema ketat, proteksi CSRF/XSS/SQLi, rate limiting pada level Gungnir, dan isolasi workload per-tenant menggunakan container/namespace Linux.

---

## 1. ARSITEKTUR MODULAR MONOLITH & TECH STACK

MaleoCloud menerapkan arsitektur **Modular Monolith** dalam satu repositori monorepo terstruktur. Setiap domain bisnis memiliki batas modul tegas (schema, service, event bus internal, dan API contract tersendiri), namun dikompilasi dan dideploy secara kohesif tanpa kompleksitas jaringan microservices yang tidak perlu.

### 1.1 Struktur High-Level System

```text
+-------------------------------------------------------------------------+
|                       EDGE & ROUTING LAYER                              |
|        Gungnir Web Server (Rust) — Auto-TLS, HTTP/2-3, WAF,             |
|        Zero-Downtime Hot Reload, Reverse Proxy, Load Balancer           |
+-----------------------+--------------------------+----------------------+
                        |                          |
         +--------------+--------------+           +----------------------+
         |  PUBLIC PORTAL & DOCS       |           | CONTROL PANEL SPA    |
         |  Astro (SSG/SSR, SEO-First) |           | Vue.js 3 + TypeScript|
         |  Landing, Pricing, Status   |           | Liquid Glass UI      |
         +--------------+--------------+           +----------+-----------+
                        |                                     |
                        +------------------+------------------+
                                           |
+------------------------------------------v------------------------------+
|              MALEOCLOUD CORE (MODULAR MONOLITH CONTROL PLANE)           |
|  [TypeScript / Node-Bun Runtime]       [Rust Native System Daemon]      |
|  - Auth & RBAC Module                  - maleo-agent (IPC / gRPC-UDS)   |
|  - Billing & Duitku Module             - Gungnir Config & Reload Engine |
|  - Hosting & Deployment Module         - Container / Runtime Orchestr.  |
|  - Ops: KPI, Task, Timeline, Shift     - Real-time Telemetry Collector  |
|  - IDE CI/CD & Webhook Gateway         - Buildpack & Artifact Runner    |
|  - Community Verification Engine       - Firewall / Quota Enforcer      |
+------------------------------------------+------------------------------+
                                           |
+------------------------------------------v------------------------------+
|            PERSISTENCE, QUEUE & HOSTED POLYGLOT WORKLOADS               |
|  PostgreSQL (Primary) | Redis (Queue/PubSub/Cache) | S3/Local Artifacts |
|  Isolated Tenant Runtimes: RuFast, Papastro, PHP, Node, Python, Go,     |
|  Rust, Java, Ruby, .NET, Static/SPA, Custom Docker/OCI                  |
+-------------------------------------------------------------------------+
```

### 1.2 Pembagian Teknologi Inti
| Lapisan | Teknologi | Peran Spesifik |
| :--- | :--- | :--- |
| **Web Server & Edge Proxy** | **Rust (`kangpcode/gungnir`)** | Web server utama menggantikan Nginx/Apache/Caddy/Traefik. Routing virtual host, TLS ACME otomatis, kompresi Brotli/Gzip, SPA `try_files`, WebSocket proxy, rate limiting, dan header fingerprinting MaleoCloud. |
| **System Daemon & CLI** | **Rust** | `maleod` (daemon host untuk manajemen container, cgroups, quota disk/CPU/RAM, sinkronisasi `Gungnirfile`, streaming log, dan backup) serta `maleo` CLI binary super cepat untuk developer. |
| **Control Plane & Business Core** | **TypeScript + JavaScript** | API Modular Monolith, orkestrasi modul bisnis (Auth, Billing, Duitku, KPI, Shift, Task, Timeline, Build Pipeline), WebSocket hub real-time, dan VS Code Extension. |
| **Control Panel Dashboard** | **Vue.js 3 (Composition API + Pinia + TS)** | Aplikasi panel pengguna & panel operasional admin bergaya Liquid Glass dengan mode Desktop dan Mobile Native-Like. |
| **Public Portal, Pricing & Docs** | **Astro + TypeScript** | Halaman landing MaleoCloud, kalkulator paket Custom, dokumentasi RuFast/Papastro/CLI, halaman status uptime publik, dan blog/changelog. |
| **Database & Queue** | **PostgreSQL + Redis** | Penyimpanan relasional transaksional (multi-schema per modul) dan Redis untuk antrean build CI/CD, pub/sub log real-time, serta session cache. |

### 1.3 Dukungan Polyglot Runtime (Semua Bahasa Pemrograman untuk Tenant)
Meskipun inti MaleoCloud dibangun dengan Rust + TS/JS + Vue + Astro, setiap aplikasi yang di-hosting oleh pengguna mendukung **semua bahasa pemrograman modern** secara terisolasi melalui Native Buildpacks & OCI Runtime:
- **First-Class Native:** RuFast (Rust/Full-stack), Papastro (PHP).
- **Web & Scripting:** PHP (7.4, 8.1, 8.2, 8.3, 8.4 + FPM/Franken/RoadRunner), Node.js (18, 20, 22, Bun, Deno), Python (3.10–3.13 + Gunicorn/Uvicorn/ASGI/WSGI), Ruby (Rails/Sinatra).
- **Compiled & Systems:** Rust (Cargo release binary), Go (1.22+), Java (OpenJDK 17/21, Spring Boot, Maven/Gradle), C#/.NET (ASP.NET Core), C/C++.
- **Frontend & Static:** Astro, Vue, React, Next.js, Nuxt, SvelteKit, Angular, Vite, HTML/CSS/JS statis.
- **Custom Container:** Dukungan penuh `Dockerfile` dan `docker-compose.yml` terisolasi.

### 1.4 Struktur Direktori Monorepo (Modular Monolith)
```text
maleocloud/
├── apps/
│   ├── portal/                 # Astro (Landing, Pricing, Docs, Status Page)
│   ├── panel/                  # Vue.js 3 + TS (Liquid Glass User & Admin Panel)
│   ├── core-api/               # TypeScript Modular Monolith Control Plane
│   └── vscode-extension/       # Ekstensi VS Code & OpenVSX (Cursor/Windsurf)
├── crates/
│   ├── maleo-gungnir-bridge/   # Integrasi native ke kangpcode/gungnir
│   ├── maleod/                 # Rust Host Daemon (Runtime, Quota, Metrics, Backup)
│   ├── maleo-cli/              # Rust CLI (`maleo deploy`, `maleo dev`, `maleo logs`)
│   └── maleo-buildpacks/       # Detektor & builder native (RuFast, Papastro, Polyglot)
├── modules/                    # Domain Modules di dalam core-api
│   ├── auth-rbac/
│   ├── hosting-projects/
│   ├── deployments-cicd/
│   ├── gungnir-routing/
│   ├── databases-storage/
│   ├── domains-dns/
│   ├── billing-duitku/
│   ├── plans-community/
│   ├── ops-kpi/
│   ├── ops-tasks/
│   ├── ops-timelines/
│   ├── ops-shifts/
│   └── observability-audit/
├── packages/
│   ├── ui-liquid-glass/        # Komponen Vue + CSS Design Tokens (Blue/White/Yellow)
│   ├── shared-types/           # Kontrak DTO & Zod schemas lintas apps
│   └── wappalyzer-signatures/  # Definisi deteksi teknologi resmi MaleoCloud
└── infra/
    ├── gungnir/                # Template Gungnirfile global & per-tenant
    └── install/                # Installer native bare-metal Linux (Debian/Ubuntu)
```

---

## 2. INTEGRASI FIRST-CLASS FRAMEWORK: RUFAST & PAPASTRO

MaleoCloud menyediakan dukungan bawaan tingkat pertama (*first-class citizen*) untuk dua framework resmi buatan Kangpcode dengan deteksi otomatis, optimasi performa Gungnir, dan template instan.

### 2.1 RuFast (`https://github.com/kangpcode/rufast`) — Dukungan Utama (Flagship)
- **Zero-Config Auto-Detection:** Mendeteksi struktur proyek RuFast secara otomatis saat push Git atau `maleo deploy`.
- **Optimized Build Pipeline:** Caching artefak kompilasi persisten (`target/` / dependency cache) untuk mempercepat build ulang hingga 5x lebih cepat.
- **Native Gungnir Integration:** Otomatis membuat konfigurasi `Gungnirfile` khusus RuFast dengan HTTP/2 multiplexing, keep-alive tuning, Brotli compression, dan zero-downtime graceful drain.
- **RuFast Telemetry Panel:** Dashboard khusus menampilkan latency per-route, memory footprint, request-per-second, dan environment variable validator.
- **One-Click Scaffold:** Menu "Create New RuFast App" langsung di panel dan VS Code extension (Starter API, Full-stack, Micro-service).
- **Prioritas Komunitas:** Proyek RuFast mendapatkan alokasi build concurrency prioritas pada tier Community dan Pro.

### 2.2 Papastro (`https://github.com/kangpcode/papastro`) — Dukungan Native Penuh
- **Zero-Config PHP & Papastro Runner:** Deteksi otomatis struktur `papastro`, pengaturan document root aman, dan routing bersih via Gungnir (tanpa ketergantungan `.htaccess` Apache).
- **Database & Migration Hook:** Integrasi instan dengan PostgreSQL/MariaDB MaleoCloud, auto-inject kredensial `.env` terenkripsi, dan hook migrasi pre-deploy/post-deploy.
- **Multi-Tenant & Wildcard Domain Ready:** Dukungan routing subdomain dinamis untuk aplikasi SaaS berbasis Papastro langsung di Gungnir.
- **OPcache & Worker Tuning:** Profil optimasi PHP runtime khusus Papastro yang bisa diubah lewat slider GUI (Dev / Production / High-Concurrency).
- **One-Click Scaffold:** Template siap pakai Papastro (SaaS Starter, Academic/Portal Kit, REST App).

---

## 3. IDENTITAS TEKNOLOGI & DETEKSI WAPPALYZER / BUILTWITH

Seluruh stack MaleoCloud (Panel, Portal, Web Server Gungnir, serta aplikasi RuFast dan Papastro yang di-hosting) wajib membawa **jejak identitas teknologi yang konsisten, bersih, dan terstandarisasi** agar dapat dikenali oleh **Wappalyzer, WhatRuns, BuiltWith, Netcraft, dan HTTP fingerprinting tools**.

### 3.1 Standar Fingerprint Stack
| Komponen | HTTP Headers | HTML Meta / DOM / JS Markers | Cookie / Asset Signatures |
| :--- | :--- | :--- | :--- |
| **MaleoCloud Platform** | `X-Powered-By: MaleoCloud`<br>`X-MaleoCloud-Region: id-bdg-1`<br>`X-MaleoCloud-Deployment: <id>` | `<meta name="generator" content="MaleoCloud">`<br>`<meta name="hosting-platform" content="MaleoCloud">` | `maleo_edge_session` (pada panel)<br>Aset CDN `/_maleo/assets/` |
| **MaleoCloud Panel** | `X-MaleoCloud-Panel: <version>` | `<meta name="application-name" content="MaleoCloud Panel">`<br>`window.__MALEOCLOUD_PANEL__ = { version, engine: "openpanel-native" }` | `maleo_panel_sid` |
| **Gungnir Web Server** | `Server: Gungnir/<version> (MaleoCloud)`<br>`X-Served-By: Gungnir` | — | Error page default menyertakan signature komentar `<!-- Served by Gungnir Web Server -->` |
| **RuFast Framework** | `X-Framework: RuFast/<version>` | `<meta name="framework" content="RuFast">`<br>`window.__RUFAST__` (opsional pada mode SSR/client) | Header opsional yang bisa di-toggle pada Enterprise |
| **Papastro Framework** | `X-Framework: Papastro/<version>` | `<meta name="generator" content="Papastro">`<br>`data-papastro-app` pada root element | `papastro_session` |

> **Catatan Keamanan (Enterprise Stealth Mode):** Pada tier Hobby, Community, Pro, dan Plus, header identitas utama aktif secara default untuk membangun ekosistem dan pengenalan teknologi. Pada tier Enterprise/Custom, admin dapat menyembunyikan nomor versi minor (`Server: Gungnir` tanpa versi detail) demi kepatuhan keamanan tanpa menghilangkan identitas platform.

### 3.2 Spesifikasi File Definisi Wappalyzer (`packages/wappalyzer-signatures/maleocloud.json`)
Sistem harus menyertakan paket definisi siap-PR untuk repositori Wappalyzer/webappanalyzer:
```json
{
  "MaleoCloud": {
    "cats": [62, 88],
    "description": "MaleoCloud is a modular cloud hosting platform and control panel built by Kangpcode.",
    "headers": {
      "X-Powered-By": "^MaleoCloud",
      "X-MaleoCloud-Region": ".+"
    },
    "meta": {
      "generator": "^MaleoCloud",
      "hosting-platform": "^MaleoCloud$"
    },
    "website": "[https://maleocloud.id](https://maleocloud.id)"
  },
  "Gungnir": {
    "cats": [22],
    "description": "Gungnir is a high-performance Rust web server and reverse proxy.",
    "headers": {
      "Server": "^Gungnir(?:/([\\d.]+))?\\;version:\\1",
      "X-Served-By": "^Gungnir$"
    },
    "website": "[https://github.com/kangpcode/gungnir](https://github.com/kangpcode/gungnir)"
  },
  "RuFast": {
    "cats": [18],
    "description": "RuFast is a high-speed application framework supported natively on MaleoCloud.",
    "headers": {
      "X-Framework": "^RuFast(?:/([\\d.]+))?\\;version:\\1"
    },
    "meta": {
      "framework": "^RuFast"
    },
    "website": "[https://github.com/kangpcode/rufast](https://github.com/kangpcode/rufast)"
  },
  "Papastro": {
    "cats": [18],
    "description": "Papastro is a modern PHP web framework created by Kangpcode.",
    "headers": {
      "X-Framework": "^Papastro(?:/([\\d.]+))?\\;version:\\1"
    },
    "meta": {
      "generator": "^Papastro"
    },
    "website": "[https://github.com/kangpcode/papastro](https://github.com/kangpcode/papastro)"
  }
}
```

---

## 4. SISTEM CI/CD & DEPLOY LANGSUNG DARI VS CODE / IDE LOKAL (VERCEL-LIKE)

Developer harus dapat men-deploy kode langsung dari editor lokal ke server produksi MaleoCloud dalam hitungan detik tanpa konfigurasi SSH manual.

### 4.1 Alur Deploy Otomatis dari IDE Lokal
1. **Ekstensi VS Code / Cursor / Windsurf (`MaleoCloud Official Extension`):**
   - Login OAuth Device Flow (`maleo login`) langsung dari sidebar IDE.
   - Panel Sidebar Native: daftar proyek, status server, environment variables, tombol **Deploy to Preview** dan **Deploy to Production**.
   - **Auto-Deploy on Save / Git Commit Mode (Opsional):** Toggle sinkronisasi otomatis ke environment Preview saat commit lokal atau trigger manual `Ctrl+Shift+M`.
   - **Streaming Build & Runtime Logs:** Output kompilasi Rust/RuFast, Papastro, Node, dan runtime log langsung tampil pada Output Channel IDE secara real-time via WebSocket.
   - **Live Health & Preview Link:** Begitu selesai, notifikasi IDE menampilkan URL live (`https://my-app-git-feat.maleo.app`) beserta tombol buka browser dan tombol **Instant Rollback**.
2. **CLI Native Rust (`maleo`):**
   - `maleo init` — Deteksi otomatis framework (RuFast, Papastro, Astro, Vue, PHP, Node, Go, Python, Rust, Docker) dan generate `maleo.json`.
   - `maleo dev` — Menjalankan dev environment lokal dengan tunnel & env sync dari server.
   - `maleo deploy` — Upload delta file terkompresi (rsync/content-addressed hash seperti Vercel) untuk preview deployment.
   - `maleo deploy --prod` — Build terisolasi, health-check otomatis, lalu switch traffic atomik di Gungnir tanpa downtime.
   - `maleo env pull / push` — Sinkronisasi secret terenkripsi.
   - `maleo rollback <deployment_id>` — Pengembalian versi dalam kurang dari 2 detik.
3. **Git-Driven CI/CD (GitHub, GitLab, Gitea, Bitbucket):**
   - Push ke branch `main` otomatis deploy ke Production.
   - Pull Request otomatis menghasilkan **Ephemeral Preview URL** dan menuliskan komentar status di PR.
4. **Zero-Downtime Atomic Cutover via Gungnir:**
   - Container/proses versi baru dinyalakan pada port internal baru.
   - `maleod` melakukan probe health-check (`/healthz` atau TCP check).
   - `maleo-gungnir-bridge` memperbarui upstream di `Gungnirfile` dan memicu atomic hot-reload (`ArcSwap`/reload tanpa putus koneksi).
   - Versi lama di-drain secara halus (*graceful shutdown*) dan disimpan sebagai snapshot untuk 1-click rollback.

---

## 5. SISTEM DESAIN UI/UX: LIQUID GLASS (DESKTOP & MOBILE NATIVE-LIKE)

Antarmuka MaleoCloud dirancang dengan estetika **Intuitive Liquid Glass**: jernih, modern, terasa ringan, memiliki kedalaman optik yang fungsional, sangat kontras untuk keterbacaan tinggi, dan responsif tanpa lag.

### 5.1 Identitas Warna (Blue, White, Yellow)
| Token | Nilai HEX / CSS | Fungsi Penggunaan |
| :--- | :--- | :--- |
| **Base Canvas (White)** | `#F8FAFC` / `#FFFFFF` | Latar utama terang yang bersih dengan subtle ambient mesh gradient biru muda & kuning hangat sangat halus di belakang lapisan kaca. |
| **Primary Brand (Maleo Blue)** | `#0B5ED7` (Hover `#094BB0`, Deep `#0F295C`) | Tombol utama, status aktif, navigasi terpilih, link, dan identitas grafis utama. |
| **Accent Energy (Maleo Yellow)** | `#F59E0B` / `#FACC15` (Soft `#FEF3C7`) | Aksen highlight, badge Pro/Community, indikator peringatan/build aktif, KPI unggulan, dan CTA prioritas. |
| **Liquid Glass Surface** | `rgba(255, 255, 255, 0.72)` + `backdrop-filter: blur(18px) saturate(165%)` | Kartu panel, modal, sidebar, command palette, dan floating action bar. |
| **Specular Glass Border** | `1px solid rgba(255, 255, 255, 0.85)` + outer hairline `rgba(11, 94, 215, 0.12)` | Memberikan efek tepian kaca cair yang presisi tanpa terlihat buram atau kotor. |
| **Semantic Status** | Success `#10B981`, Warning `#F59E0B`, Danger `#EF4444`, Info `#0B5ED7` | Status server, pipeline CI/CD, dan tagihan. |

### 5.2 Tipografi & Prinsip Desain
- **Font Pairing (Non-Generic):** `Plus Jakarta Sans` atau `Space Grotesk` untuk heading/display, `Inter` untuk body UI padat, dan `JetBrains Mono` untuk terminal, log build, `Gungnirfile`, dan metrik angka (`tabular-nums`).
- **Adaptive Dark Glass (Opsional Toggle):** Menyediakan tema terang (*Pure Daylight Glass* — default) dan mode malam (*Deep Cobalt Glass* berbasis `#071329` dengan aksen biru & kuning) yang tersinkronisasi preferensi pengguna.

### 5.3 Pengalaman Dual-Mode: Desktop vs Mobile Native-Like
1. **Desktop Mode (`>= 1024px`) — High-Efficiency Cloud Command Center:**
   - Sidebar kaca vertikal yang bisa diperkecil (*collapsible*) dengan pengelompokan modul jelas.
   - Global Command Palette (`Cmd/Ctrl + K`) untuk lompat cepat ke proyek, trigger deploy, cari log, cek shift, atau buka terminal.
   - Split-pane view: misalnya daftar deployment di kiri dan live streaming terminal/log di kanan tanpa pindah halaman.
   - Tabel data interaktif dengan filter, sorting, bulk actions, dan keyboard shortcuts.
2. **Mobile Mode (`< 1024px`) — Intuitif Seperti Aplikasi Mobile Native:**
   - **Floating Glass Bottom Navigation Bar** di area ibu jari (*thumb zone*): maksimal 5 menu inti (Home, Projects, Deploy/Activity, Ops/Billing, Menu).
   - **Native-Style Gesture & Transitions:** Transisi halaman geser (*slide-in/out*), *pull-to-refresh* nyata untuk menyegarkan status server, dan *swipe actions* pada item tugas/deployment.
   - **Draggable Bottom Sheets:** Semua modal, filter, pengaturan cepat, dan aksi rollback muncul sebagai bottom sheet kaca yang bisa ditarik ke bawah (*swipe-to-dismiss*) layaknya iOS/Android native.
   - **Mobile-First Card Stack:** Tabel kompleks otomatis berubah menjadi kartu ringkas terstruktur dengan tombol aksi cepat satu ketukan (Restart, Rollback, View Logs, Check-in Shift).
   - **PWA Ready:** Manifest, Service Worker, offline shell, dan Push Notification untuk alert downtime, build gagal, pengingat jadwal shift, serta konfirmasi pembayaran.

---

## 6. STRUKTUR ROLE (RBAC), DASHBOARD & OPERASIONAL INTERNAL

MaleoCloud bukan hanya panel hosting untuk pelanggan, tetapi juga pusat kendali operasional tim internal MaleoCloud (KPI, Timeline, Tugas, dan Jadwal/Shift).

### 6.1 Matriks Role & Hak Akses (RBAC Granular)
| Kategori | Role | Ruang Lingkup & Wewenang |
| :--- | :--- | :--- |
| **Internal Platform** | **Superadmin (Founder / Principal)** | Kontrol penuh seluruh infrastruktur node, Gungnir global, paket harga, verifikasi pembayaran manual & Duitku, persetujuan paket Community, manajemen role staf, KPI seluruh divisi, audit log penuh. |
| **Internal Platform** | **NOC / SRE Engineer** | Manajemen node server, monitoring Gungnir & container health, respons insiden, eksekusi jadwal shift on-call, manajemen timeline maintenance, update status page publik. |
| **Internal Platform** | **Support & Billing Officer** | Verifikasi bukti transfer manual, manajemen tiket pelanggan, review pengajuan syarat paket Community, pencatatan tugas support, akses dashboard shift & KPI pribadi. |
| **Internal Platform** | **Ops Manager / Team Lead** | Menyusun jadwal/shift tim, menetapkan target KPI, memonitor timeline proyek internal, mendistribusikan task board, dan menyetujui tukar shift. |
| **Customer / Tenant** | **Organization Owner** | Kontrol penuh tim/organisasi, manajemen paket langganan & pembayaran, undang anggota, kelola semua proyek, domain, dan database. |
| **Customer / Tenant** | **Team Developer** | Deploy proyek via IDE/CLI/Git, kelola env vars, baca log, restart runtime, akses database dev/staging (tanpa akses billing/hapus organisasi). |
| **Customer / Tenant** | **Billing & Finance Viewer** | Hanya melihat invoice, riwayat transaksi Duitku/manual, dan mengunduh faktur pajak/PDF. |
| **Customer / Tenant** | **Individual User** | Pengguna mandiri pada tier Hobby, Community, atau Pro untuk mengelola proyek, domain, database, dan tagihan pribadi. |

### 6.2 Dashboard Spesifik Per Role
- **Superadmin Executive Dashboard:** MRR/ARR real-time, grafik pembayaran Duitku vs Manual, kesehatan klaster node & Gungnir throughput, antrean verifikasi Community & Transfer Manual, ringkasan KPI seluruh divisi, dan tim yang sedang bertugas pada shift aktif saat ini.
- **NOC / SRE & Ops Dashboard:** Peta kesehatan node real-time (CPU, RAM, Disk I/O, Network), insiden aktif, jadwal shift on-call hari ini + tombol Check-in/Handover, antrean tugas pemeliharaan, dan timeline maintenance mendatang.
- **Support & Billing Dashboard:** Antrean tiket SLA, antrean validasi bukti bayar manual, antrean verifikasi syarat akun Community, dan indikator pencapaian KPI harian.
- **Developer / Customer Dashboard:** Daftar proyek aktif dengan status build & URL live, penggunaan kuota resource (vCPU/RAM/NVMe/Bandwidth), aktivitas deployment terbaru dari VS Code/Git, pintasan deploy RuFast & Papastro, serta status langganan/tagihan.

### 6.3 Modul Operasional Internal (KPI, Timeline, Tugas, Jadwal & Shift)
1. **Modul KPI (Key Performance Indicators):**
   - KPI Infrastruktur & Platform: Uptime SLA (%), Average Response Time Gungnir (ms), Build Success Rate (%), Mean Time To Recovery (MTTR).
   - KPI Bisnis: MRR, Conversion Rate (Hobby/Community ke Pro/Plus), Churn Rate, Waktu Verifikasi Manual Payment.
   - KPI Tim & Individu: Target vs Realisasi per staf/divisi, skor pencapaian berbobot, evaluasi periode bulanan/kuartalan, dan ekspor laporan PDF/CSV.
2. **Modul Timeline (Roadmap, Maintenance & Incident Timeline):**
   - Tampilan Gantt / Vertical Chronological Timeline untuk: (a) Roadmap pengembangan fitur MaleoCloud, (b) Jadwal maintenance infrastruktur terencana, (c) Kronologi insiden (*Incident Timeline & Post-Mortem*), dan (d) Riwayat rilis proyek pelanggan.
   - Terhubung langsung ke Status Page publik Astro saat insiden atau maintenance ditandai publik.
3. **Modul Tugas (Task Management):**
   - Tampilan **Kanban Board** (Backlog, In Progress, Review/QA, Done) dan **List View**.
   - Relasi langsung ke modul lain: sebuah tiket pelanggan, alert server, atau milestone timeline dapat diubah menjadi Task dengan prioritas (Low, Medium, High, Critical), assignee, tenggat waktu, checklist sub-tugas, komentar, dan pelacakan waktu.
4. **Modul Jadwal & Shift (Shift & On-Call Scheduling):**
   - Kalender Roster 24/7 (Shift Pagi, Shift Siang/Sore, Shift Malam, dan On-Call Backup).
   - Fitur **Check-in / Check-out Shift** dengan timestamp, **Shift Handover Notes** (catatan estafet masalah terbuka ke petugas shift berikutnya), dan alur **Request Tukar Shift** dengan persetujuan Ops Manager.
   - Integrasi notifikasi otomatis sebelum shift dimulai dan eskalasi alert insiden hanya ke engineer yang sedang aktif di shift tersebut.

---

## 7. MODUL LENGKAP, MENU NAVIGASI & FITUR CONTROL PANEL

Seluruh fitur inti OpenPanel (`stefanpejcic/openpanel`) direkonstruksi secara native dan diperluas untuk arsitektur Gungnir + Modern PaaS.

### 7.1 Struktur Menu Navigasi
**A. Customer Control Panel (`panel.maleocloud.id`)**
1. **Overview** — Ringkasan proyek, kuota, metrik cepat, shortcut deploy.
2. **Projects & Apps** — Daftar aplikasi, Deployments, Preview URLs, Environment Variables, Build Settings, Rollback, RuFast/Papastro Studio.
3. **Web Server (Gungnir)** — Virtual Hosts, Visual `Gungnirfile` Editor, Auto-SSL (Let's Encrypt/ZeroSSL), Reverse Proxy, Load Balancer, Redirects, Caching & Compression (Brotli/Gzip), Rate Limiting & WAF Rules.
4. **Runtimes & Languages** — Pemilih versi PHP, Node.js, Python, Go, Rust, Java, Ruby, .NET, Docker Compose, Process/Queue Workers.
5. **Databases** — PostgreSQL, MariaDB/MySQL, Redis, MongoDB, SQLite Browser, User Privileges, Automated Snapshots & Point-in-Time Restore.
6. **Domains & DNS** — Custom Domains, Wildcard SSL, DNS Zone Manager (A, AAAA, CNAME, MX, TXT, SRV, CAA).
7. **Files, SSH & Terminal** — Liquid Glass File Manager (edit kode, upload/extract), SFTP Accounts, SSH Key Manager, Interactive Web Terminal (`xterm.js`).
8. **Cron & Automations** — Visual Cron Scheduler, Webhook Triggers, Background Daemons.
9. **Email Services** — Mailboxes, Forwarders, DKIM/SPF/DMARC generator, SMTP Relay logs.
10. **Observability** — Real-time Metrics (CPU/RAM/Net/Disk), Live Log Tail & Search, Alert Webhooks (Discord/Telegram/Slack/Email).
11. **Marketplace (One-Click)** — RuFast Starters, Papastro Starters, WordPress, n8n, Ghost, Supabase Self-Host, Directus, dll.
12. **Team & Security** — Anggota Tim & RBAC, API Tokens, CLI/IDE Sessions, 2FA/TOTP, Passkeys, Activity Audit Logs.
13. **Billing & Plans** — Paket Aktif, Upgrade/Custom Calculator, Verifikasi Akun Community, Invoice, Pembayaran Duitku & Manual Transfer.

**B. Internal Admin & Ops Panel (`ops.maleocloud.id` / Admin Switcher)**
1. **Executive Overview** — Kesehatan platform global, revenue, shift aktif.
2. **Infrastructure & Nodes** — Manajemen server fisik/VPS, distribusi beban, `maleod` health, konfigurasi global Gungnir.
3. **Tenants & Subscriptions** — Manajemen pengguna, suspend/unsuspend, override kuota, impersonate aman (dengan audit log).
4. **Community Verification Queue** — Review & approval syarat akun Community.
5. **Finance & Billing Ops** — Transaksi Duitku, Antrean Verifikasi Transfer Manual, Laporan Pendapatan, Manajemen Paket & Kupon.
6. **KPI & Analytics** — Scorecard KPI perusahaan, divisi, dan individu.
7. **Tasks Board** — Kanban & List tugas operasional dan engineering.
8. **Timelines & Incidents** — Roadmap internal, jadwal maintenance, manajemen insiden & status page.
9. **Schedules & Shifts** — Roster shift, kalender on-call, persetujuan tukar shift, handover logs.
10. **System Audit & Security** — Log akses admin, firewall global, pembaruan signature Wappalyzer.

**C. Public Portal (`maleocloud.id` — Astro)**
- Landing Page Liquid Glass (Showcase Gungnir, RuFast, Papastro, IDE Deploy).
- Halaman Harga Interaktif + Kalkulator Paket Custom.
- Halaman Program Community (Daftar Syarat & Manfaat).
- Dokumentasi Teknis Lengkap (CLI, VS Code Extension, Gungnir, RuFast, Papastro, API).
- Status Page Uptime Real-Time.

---

## 8. PAKET HARGA (PLANS) & SISTEM PEMBAYARAN (MANUAL + DUITKU)

### 8.1 Tabel Perbandingan Paket MaleoCloud
| Fitur / Spesifikasi | Hobby (Gratis) | Community (Gratis + Syarat) | Pro | Plus | Enterprise | Custom |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Harga** | Rp 0 / bln | Rp 0 / bln (Terverifikasi) | Mulai Rp 79.000 / bln | Mulai Rp 249.000 / bln | Mulai Rp 1.499.000 / bln | Sesuai Konfigurasi Slider |
| **Target Pengguna** | Belajar & eksperimen pribadi | Open-source, Mahasiswa, Komunitas IT, Pengguna RuFast/Papastro | Developer solo & freelancer produksi | Startup, agensi, tim berkembang | Perusahaan, institusi, misi kritis | Kebutuhan workload spesifik |
| **vCPU / RAM / NVMe** | 0.5 vCPU / 512 MB / 2 GB | **2 vCPU / 2 GB / 15 GB** | 2 vCPU / 4 GB / 40 GB | 4 vCPU / 8 GB / 100 GB | 16+ vCPU / 32+ GB / 500 GB+ Dedicated | Kustom (Slider vCPU, RAM, NVMe, BW) |
| **Maks. Proyek Aktif** | 2 Proyek (sleep jika idle 30m) | **6 Proyek (Always-On)** | 15 Proyek (Always-On) | 40 Proyek (Always-On) | Unlimited | Kustom |
| **Custom Domain + Auto SSL** | Subdomain `*.maleo.app` | **Ya (hingga 3 domain)** | Ya (Unlimited) | Ya (Unlimited) | Ya + Dedicated IP & Wildcard | Kustom |
| **Database Managed** | 1 DB (256 MB) | **3 DB (2 GB total)** | 10 DB (15 GB) | 25 DB (50 GB) | Unlimited / Dedicated Cluster | Kustom |
| **RuFast & Papastro Boost** | Standar | **Priority Build Cache** | Priority Build Cache | Dedicated Build Worker | Isolated Build Cluster | Kustom |
| **IDE / CLI Auto-Deploy** | Ya | Ya + Preview URLs | Ya + Preview URLs | Ya + Staging & Team RBAC | Ya + Private Git & SSO | Ya |
| **Backup Otomatis** | Manual saja | Mingguan (retensi 2) | Harian (retensi 7) | Harian (retensi 30) | Per-jam + Multi-Region | Kustom |
| **SLA & Support** | Forum Komunitas | Forum + Priority Community | Email & Ticket (24 jam) | Priority Ticket (4 jam) | 99.99% SLA + Dedicated NOC Shift | Kustom SLA |

### 8.2 Mekanisme & Syarat Paket Community (Gratis Lebih Unggul dari Hobby)
Paket **Community** sengaja dibuat jauh lebih bertenaga daripada Hobby, namun menerapkan **Community Eligibility & Compliance Engine** agar tepat sasaran dan mencegah penyalahgunaan (*abuse*):
1. **Syarat Kelayakan (Pilih minimal 1 jalur verifikasi):**
   - **Jalur Open Source:** Memiliki repositori publik aktif (GitHub/GitLab) berlisensi OSI yang di-deploy ke MaleoCloud dengan minimal riwayat commit organik.
   - **Jalur Akademik / Mahasiswa / Komunitas:** Verifikasi kartu mahasiswa (KTM) / email institusi pendidikan (`.ac.id` / `.edu`) atau surat/profil komunitas teknologi/UKM/organisasi resmi.
   - **Jalur Ekosistem Kangpcode:** Proyek aktif yang dibangun menggunakan framework **RuFast** atau **Papastro** secara terbuka/edukatif.
2. **Kewajiban Kepatuhan Aktif:**
   - Bersifat **non-komersial / edukasi / proyek komunitas / open-source** (tidak digunakan untuk judi online, phishing, crypto mining, atau SaaS komersial berbayar berskala besar).
   - Memasang badge atribusi ringan `"Powered by MaleoCloud"` atau mempertahankan HTTP header standar MaleoCloud (`X-Powered-By: MaleoCloud`) pada aplikasi web yang di-hosting.
   - Verifikasi ulang otomatis setiap 6 bulan (perpanjangan 1 klik selama syarat masih terpenuhi).
3. **Alur Sistem:** Pengguna mengajukan form Community di panel -> pengecekan otomatis (cek repo GitHub API / validasi domain email / cek header atribusi) -> masuk antrean review admin -> disetujui -> resource langsung di-upgrade otomatis oleh `maleod`.

### 8.3 Sistem Pembayaran: Payment Gateway Duitku & Transfer Manual
1. **Integrasi Native Duitku Payment Gateway:**
   - Mendukung metode lengkap Duitku: **QRIS**, **Virtual Account** (BCA, Mandiri, BNI, BRI, Permata, CIMB, BSI), **E-Wallet** (OVO, DANA, ShopeePay, LinkAja), **Retail** (Alfamart, Indomaret), dan **Kartu Kredit**.
   - **Alur Transaksi:**
     - Checkout membuat `invoice` (`PENDING`) -> memanggil Duitku Create Transaction API v2 dengan signature `SHA256(merchantCode + merchantOrderId + paymentAmount + apiKey)` -> menyimpan `reference`, `paymentUrl`, `vaNumber`/`qrString`, dan waktu kedaluwarsa.
     - Endpoint Webhook `POST /api/v1/billing/webhooks/duitku`: memverifikasi signature `MD5(merchantCode + amount + merchantOrderId + apiKey)`, memeriksa idempotensi (`transaction_id`), mengubah status invoice menjadi `PAID`, lalu memicu event internal `billing.invoice.paid` untuk **auto-provisioning/upgrade kuota container seketika**.
   - Mode Sandbox & Production dapat dikonfigurasi aman via ENV terenkripsi.
2. **Integrasi Pembayaran Manual (Bank Transfer):**
   - Pengguna memilih rekening tujuan (BCA, Mandiri, BNI, BRI, BSI) yang dikelola oleh Superadmin.
   - Sistem otomatis membangkitkan **3 digit kode unik transaksi** (contoh: `Rp 79.247`) dan batas waktu transfer (24 jam).
   - Pengguna mengunggah **bukti transfer** (JPG/PNG/PDF, tersimpan aman dengan validasi MIME/ukuran) beserta nama pengirim.
   - Invoice masuk ke **Antrean Verifikasi Pembayaran Manual** pada Dashboard Billing Officer / Superadmin (notifikasi real-time).
   - Saat admin klik **Approve**, sistem menerbitkan kwitansi PDF resmi, memperbarui masa aktif langganan, dan memicu provisioning otomatis. Jika **Reject**, admin wajib mengisi alasan penolakan yang terkirim ke pengguna agar dapat mengunggah ulang bukti.

---

## 9. SKEMA DATABASE INTI (POSTGRESQL MULTI-SCHEMA)

Rancang migrasi SQL/ORM terstruktur dengan indeks optimal untuk entitas berikut:
- **Schema `identity`:** `users`, `sessions`, `roles`, `permissions`, `role_permissions`, `organizations`, `organization_members`, `api_tokens`, `passkeys`, `audit_logs`.
- **Schema `hosting`:** `nodes`, `projects`, `project_frameworks` (rufast, papastro, polyglot), `deployments`, `deployment_logs`, `env_variables` (AES-256-GCM encrypted), `gungnir_routes`, `ssl_certificates`, `databases_instances`, `dns_zones`, `dns_records`, `cron_jobs`, `backups`.
- **Schema `billing`:** `plans`, `custom_plan_quotes`, `subscriptions`, `invoices`, `payment_transactions` (provider: `duitku` | `manual`), `manual_payment_proofs`, `bank_accounts`, `community_verifications`.
- **Schema `operations`:** `kpi_definitions`, `kpi_records`, `timelines`, `timeline_events`, `incidents`, `tasks`, `task_comments`, `shift_templates`, `shift_schedules`, `shift_attendances`, `shift_handovers`, `shift_swap_requests`.

---

## 10. TASKLIST EKSEKUSI PER TAHAPAN (PHASE 0 — PHASE 9)

Kerjakan pengembangan secara bertahap dan terverifikasi. Setiap fase harus lulus pengujian unit, integrasi, dan keamanan sebelum berlanjut ke fase berikutnya.

### Phase 0: Foundation, Monorepo & Modular Monolith Bootstrap
- [ ] Inisialisasi struktur monorepo (`apps/`, `crates/`, `modules/`, `packages/`, `infra/`) dengan workspace Rust (Cargo) dan TypeScript (pnpm/Turborepo).
- [ ] Setup PostgreSQL multi-schema, Redis, migrasi database awal, dan sistem konfigurasi environment tervalidasi (Zod & Rust `serde`).
- [ ] Definisikan kontrak Event Bus internal Modular Monolith dan protokol IPC/gRPC (Unix Domain Socket) antara `core-api` (TS) dan `maleod` (Rust).
- [ ] Implementasikan standar logging terstruktur (JSON), error handling terpusat, dan health-check endpoints.

### Phase 1: Native Web Server (Gungnir) & OpenPanel Core Refactoring
- [ ] Integrasikan `https://github.com/kangpcode/gungnir` melalui crate `maleo-gungnir-bridge` sebagai web server & reverse proxy utama.
- [ ] Bangun generator `Gungnirfile` dinamis (virtual hosts, SSL/ACME auto-TLS, Brotli/Gzip, SPA `try_files`, WebSocket proxy, rate limiting, dan WAF dasar).
- [ ] Implementasikan zero-downtime hot reload pada Gungnir saat ada perubahan route atau deployment baru.
- [ ] Refactor kapabilitas inti `https://github.com/stefanpejcic/openpanel` menjadi modul native Rust `maleod`: isolasi tenant container/OCI, kuota cgroups (CPU/RAM/IO/Disk), manajemen user sistem, dan manajemen service tanpa sisa branding upstream.
- [ ] Terapkan standar header & signature **Wappalyzer** pada Gungnir, Panel, dan template aplikasi (`packages/wappalyzer-signatures`).

### Phase 2: Identity, RBAC & Multi-Tenant Security Core
- [ ] Bangun modul `auth-rbac` dengan dukungan email/password (Argon2id), 2FA TOTP, Passkeys, OAuth GitHub/GitLab, serta Device Flow untuk CLI & VS Code.
- [ ] Implementasikan matriks RBAC granular (Superadmin, NOC/SRE, Support/Billing, Ops Manager, Org Owner, Developer, Billing Viewer, Individual User).
- [ ] Bangun sistem Audit Log immutable untuk seluruh aksi sensitif (login, perubahan role, deploy, approval pembayaran, perubahan konfigurasi Gungnir).
- [ ] Implementasikan manajemen API Token dengan scope izin terbatas dan masa berlaku.

### Phase 3: Polyglot Buildpacks + First-Class RuFast & Papastro Engine
- [ ] Bangun crate `maleo-buildpacks` untuk auto-deteksi dan build terisolasi semua bahasa pemrograman (PHP, Node, Python, Go, Rust, Java, Ruby, .NET, Static, Docker).
- [ ] Implementasikan dukungan utama **RuFast (`kangpcode/rufast`)**: detektor proyek, persistent Cargo/build cache, template `Gungnirfile` khusus RuFast, one-click scaffold, dan metrik runtime khusus.
- [ ] Implementasikan dukungan native **Papastro (`kangpcode/papastro`)**: detektor proyek, PHP runtime & OPcache tuner, auto-inject DB `.env`, migrasi pre-deploy, dukungan wildcard multi-tenant, dan one-click scaffold.
- [ ] Bangun sistem artifact storage, health-check probing, atomic cutover, dan 1-click instant rollback.

### Phase 4: Liquid Glass Design System & Dual-Mode Panel UI (Vue.js + Astro)
- [ ] Bangun package `ui-liquid-glass` dengan token warna **Maleo Blue, White, dan Maleo Yellow**, permukaan frosted glass adaptif, tipografi kustom (`Plus Jakarta Sans` + `Inter` + `JetBrains Mono`), dan ikon SVG bersih tanpa emoji.
- [ ] Implementasikan layout **Desktop Command Center** (collapsible glass sidebar, `Cmd+K` command palette, split-pane logs/editor, data tables).
- [ ] Implementasikan layout **Mobile Native-Like** (floating bottom navigation bar, swipeable bottom sheets, pull-to-refresh, thumb-zone actions, PWA manifest & push notifications).
- [ ] Bangun seluruh halaman Customer Control Panel (`apps/panel`): Overview, Projects, Gungnir Manager, Runtimes, Databases, Domains/DNS, File Manager, Web Terminal (`xterm.js`), Cron, Email, Observability, Marketplace, dan Team.
- [ ] Bangun Public Portal menggunakan **Astro** (`apps/portal`): Landing Page, halaman Pricing + kalkulator paket Custom, halaman Program Community, Dokumentasi interaktif, dan Status Page publik.

### Phase 5: Vercel-Like CI/CD, Rust CLI & VS Code Extension
- [ ] Bangun binary Rust `maleo-cli` (`login`, `init`, `dev`, `deploy`, `deploy --prod`, `logs`, `env`, `rollback`, `domains`).
- [ ] Implementasikan delta file sync terkompresi agar upload dari mesin lokal ke server sangat cepat.
- [ ] Bangun **MaleoCloud VS Code / IDE Extension** (`apps/vscode-extension`) dengan sidebar proyek, tombol 1-klik Deploy Preview/Prod, streaming log real-time di Output panel, manajemen env, dan mode auto-deploy opsional.
- [ ] Bangun Git Webhook Gateway (GitHub, GitLab, Gitea) untuk auto-deploy branch produksi dan pembuatan Ephemeral Preview URL per Pull Request.

### Phase 6: Pricing Tiers, Community Verification & Billing (Duitku + Manual)
- [ ] Implementasikan katalog paket: **Hobby (Gratis)**, **Community (Gratis bersyarat)**, **Pro**, **Plus**, **Enterprise**, dan **Custom** (kalkulator resource dinamis dengan harga otomatis).
- [ ] Bangun **Community Verification Engine**: form pengajuan jalur Open Source / Akademik / Ekosistem RuFast-Papastro, pengecekan otomatis atribusi/repo, antrean persetujuan admin, dan siklus re-verifikasi 6 bulanan.
- [ ] Integrasikan **Duitku Payment Gateway** penuh: daftar kanal pembayaran (QRIS, VA, E-Wallet, Retail, CC), pembuatan transaksi bertanda tangan, halaman instruksi pembayaran, dan webhook callback idempoten dengan auto-provisioning seketika.
- [ ] Bangun alur **Pembayaran Manual**: manajemen rekening bank, generator kode unik 3 digit, upload bukti transfer tervalidasi, antrean approval admin, notifikasi status, dan generator faktur/kwitansi PDF otomatis.
- [ ] Hubungkan siklus hidup langganan (grace period, pengingat jatuh tempo, auto-suspend aman, dan auto-reactivate saat lunas) ke `maleod`.

### Phase 7: Internal Operations Suite (KPI, Timeline, Task & Shift Management)
- [ ] Bangun **Modul KPI**: definisi metrik otomatis (tarik langsung dari billing, uptime Gungnir, dan tiket) & metrik target staf, visualisasi scorecard, dan ekspor laporan.
- [ ] Bangun **Modul Timeline**: kalender kronologis & Gantt untuk roadmap internal, jadwal maintenance terencana, dan Incident Timeline yang tersinkronisasi dengan Status Page Astro.
- [ ] Bangun **Modul Task Management**: Kanban Board & List View terintegrasi dengan insiden, tiket, dan milestone; lengkap dengan prioritas, sub-task, assignee, dan komentar.
- [ ] Bangun **Modul Jadwal & Shift**: roster shift 24/7, on-call rotation, check-in/check-out shift, form Handover Notes antar-shift, alur permintaan tukar shift + approval, serta routing alert otomatis ke petugas shift aktif.
- [ ] Bangun Dashboard khusus per Role internal (Superadmin, NOC/SRE, Support/Billing, Ops Manager).

### Phase 8: Observability, Security Hardening & Compliance
- [ ] Bangun kolektor metrik real-time pada `maleod` (CPU, RAM, Disk I/O, Network, RPS Gungnir, latency p95/p99) dan tampilkan grafik interaktif di panel.
- [ ] Implementasikan Security Center: firewall per-node/proyek, proteksi brute-force otomatis, isolasi jaringan antar-tenant, pemindaian batas resource, dan enkripsi secret at-rest.
- [ ] Lakukan uji penetrasi internal: verifikasi tidak ada container breakout, IDOR antar-tenant, kebocoran header rahasia, atau celah manipulasi webhook Duitku.
- [ ] Verifikasi deteksi teknologi menggunakan ekstensi/CLI **Wappalyzer** pada portal, panel, Gungnir, demo app RuFast, dan demo app Papastro.

### Phase 9: Packaging, Installer Native & Production Launch
- [ ] Bangun skrip installer bare-metal Linux (`curl -sSL https://get.maleocloud.id | sudo sh`) yang memasang `gungnir`, `maleod`, `core-api`, PostgreSQL, Redis, dan panel secara otomatis.
- [ ] Lakukan load testing pada Gungnir dan control plane (benchmark throughput, concurrent deploys, dan failover node).
- [ ] Publikasikan ekstensi `MaleoCloud` ke VS Code Marketplace & OpenVSX serta rilis binary `maleo-cli` untuk Linux, macOS, dan Windows.
- [ ] Siapkan dokumentasi operasional NOC, SOP verifikasi Community & Transfer Manual, serta PR resmi definisi teknologi ke repositori Wappalyzer.

---

## 11. DEFINITION OF DONE (STANDAR KUALITAS WAJIB)

Setiap fitur dan pull request dianggap selesai hanya jika memenuhi seluruh kriteria berikut:
1. **Fungsional End-to-End:** Terhubung ke database PostgreSQL/Redis dan daemon `maleod`/Gungnir nyata tanpa data tiruan.
2. **Responsif Sempurna:** Diuji pada viewport Desktop (`1440px`, `1280px`) dan Mobile (`390px`, `360px`) dengan perilaku navigasi mobile native-like yang mulus.
3. **Konsistensi Visual:** Menggunakan token Liquid Glass (Biru, Putih, Kuning), kontras WCAG AA, dan bebas emoji.
4. **Identitas Terdeteksi:** Header dan metadata MaleoCloud, Gungnir, RuFast, dan Papastro terverifikasi muncul sesuai aturan tier.
5. **Teruji & Aman:** Lulus type-check (`tsc --noEmit`), `cargo clippy -- -D warnings`, `cargo test`, test integrasi API/webhook Duitku, dan pemeriksaan RBAC.


---
*Dokumen Cetak Biru & Master Prompt Resmi MaleoCloud — Dirancang untuk Kangpcode (Dhafa Nazula Permadi).*