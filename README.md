# Freedom Platform

想貢獻一個功能？從[模組貢獻指南](docs/development/module-contributions.md)查詢模組、建立骨架與提交 PR。
要在自己的 Repo 做公會工具、遊戲或串接 Agent，先看[在自己的 Repo 基於自由工坊開發](docs/development/build-on-freedom.md)。

共同基礎收尾從 [Foundation Complete](docs/platform-plan/execution/unified-foundation/closeout.md) 開始；
[現況快照](docs/platform-plan/execution/unified-foundation/current-state.json)區分已合併、已部署與實際驗收，
[原需求證據](docs/platform-plan/execution/unified-foundation/requirement-evidence.json)是逐項狀態的唯一索引。

<!-- freedom-repository-guide:start -->
## 在自由工坊的位置

[自由工坊](https://freetwai.com) 讓會員先選擇公會並領取 Repo 技能書（定位測驗可稍後補做），再以供貨、商店、開源作品、行銷與小隊共同完成成果。

自由工坊的會員入口、中央資料庫與跨模組業務規則。 已提供 email 註冊、選主要公會（定位測驗可稍後補做）、公會與技能書、會員隱私、小隊、供貨與商店草稿、作品共創、行銷紀錄、Access 管理與公會長本人確認。

正式買家結帳、平台代收款、銀行實收核實、通用 Agent 執行授權都不能由目前的預覽紀錄推定已完成。

本 repo 的維護者負責「自由工坊的會員入口、中央資料庫與跨模組業務規則。」這個模組；公會職稱與自填 GitHub slug 不授予寫入權。

## Core Modules

- `apps/` - 應用程式與伺服器入口 (如前端的 portal-web 及 Hono 伺服器 platform-api)。
- `modules/` - 平台核心的業務邏輯實作。
- `packages/` - 共用套件，包含資料庫 (db)、連線 (client-connections)、SDK 等共用工具。
- `contracts/` - API 契約、訊息 schemas 以及預覽/執行期的定義檔。

## Developer Usage

需要 Node.js 24 與 Docker Compose。以下指令只用於本專案的隔離本機 PostgreSQL；先確認 `127.0.0.1:54339` 是 [compose.yaml](compose.yaml) 的開發資料庫，沒有轉送到 staging、production 或其他環境。`NODE_ENV` 不是資料庫隔離保護，不要藉由改成 `development` 對其他環境執行這些指令。

```sh
# 1. 安裝套件相依性
npm ci

# 2. 啟動本機資料庫，明確覆寫終端可能繼承的連線，再建立測試資料
npm run db:up
export DATABASE_URL='postgresql://freedom_local:local-development-only@127.0.0.1:54339/freedom_local'
npm run db:migrate
npm run db:seed

# 3. 建置靜態資源
npm run build

# 4. 啟動伺服器
npm run start
```

`npm run demo` 也會執行 migration 與 seed，必須先完成相同的本機資料庫確認與 `DATABASE_URL` 設定；完整流程見[啟動本機版本](#啟動本機版本)。

測試指令包含 `npm run test:e2e` (使用 Playwright 測試)，也可以參考 package.json 了解更多如 `npm test` 或是 `npm run test:contracts` 的測試腳本。

訪客可直接閱讀[社群規則](https://freetwai.com/rules)與[隱私說明](https://freetwai.com/privacy)。公開分享的網址可能繼續流通，首頁列出與否不改變網址的公開性。本人可用 `POST /api/v1/shares/:share_id/retract` 撤回自己的分享，其他人的分享與原網站內容仍可能存在。

## API Specifications

後端 API 是以 [Hono](https://hono.dev/) 搭配 Node 伺服器 (`@hono/node-server`) 所實作，多數核心的應用程式邏輯與路由都在 `apps/platform-api/` 底下。API 設計採用標準的 JSON request / response，包含認證 (session/cookie) 以及標準的 `Idempotency-Key`。詳細的會員與社群 API 規格及路由合約，請參考 [docs/development/member-api.md](docs/development/member-api.md)。

程式／內容入口：[apps/portal-web/src/modules/](apps/portal-web/src/modules/)、[apps/platform-api/src/routes/](apps/platform-api/src/routes/)、[modules/](modules/)、[migrations/](migrations/)、[packages/db/](packages/db/)。協作先讀 [CONTRIBUTING.md](CONTRIBUTING.md)，讓 Agent 讀 [AGENTS.md](AGENTS.md)；從[本倉 Issues](https://github.com/FreeTWAI/freedom-platform/issues)認領、[查看既有 PR](https://github.com/FreeTWAI/freedom-platform/pulls)避免重工。

會員、權限、公會、商品、商店、合作和稽核的權威寫入在本 repo 的 API／PostgreSQL。外倉用版本化契約；本機、staging、public 使用分開的資料庫。GitHub Issue／PR 保存程式協作事實；Seller／bank 保存實收事實。 跨 repo 的協定由[中央平台](https://github.com/FreeTWAI/freedom-platform)維護。
<!-- freedom-repository-guide:end -->

本 workspace 保存 Freedom 大平台的完整規格，以及 **0.16.0 自由工坊會員入口**。內建目錄為 20 個內建公會、60 本技能書（66 個原作 repo 指引）；管理員另可核准會員申請的自訂公會。新會員註冊後選擇主要公會並取得 Repo 技能書（定位測驗可稍後補做），再以「動態」「探索」「公會」「自動化」「我的」五個空間進入供貨、商店、作品、行銷、小隊、公會專屬工具（`#guilds/<guild_key>/tools/<tool_id>`）、統一「＋分享」對話框（`ShareBox`）與分享貢獻帳本，並提供受權限邊界保護的會員 Agent 通道（`/agent.md`、`/api/v1/mcp` 與 [contracts/agent/v1/openapi.json](contracts/agent/v1/openapi.json)）。會員名片有個別聯絡欄位的可見範圍。各模組共用中央會員與 PostgreSQL。

API 的 Node／Worker 共用 request middleware 僅在耗時 ≥ 1000 ms 或最終 status ≥ 500 時，以 `console.warn` 輸出一行 JSON：`{event, method, route, status, duration_ms}`。5xx 優先使用 `server_error`，其餘為 `slow_request`；耗時包含 I/O 等待，`route` 是含 sub-app prefix 的 Hono 路由樣板，未匹配時為 `unmatched`，不記錄實際 path／params、query、headers、cookie、body、user ID 或錯誤內容。快速 2xx／4xx 不新增 log，既有錯誤回應與 `request_failed` 保留。正式環境的 Worker 已部署這項記錄機制。

0.16.0（2026-12-27，已部署至 staging 與正式環境）以分享的物件為主體：訪客先看得到，會員一步參與。新增 migrations 222–225（名片訪客協助案件、分享公開列出、信箱驗證碼、討論區通知）。staging 與正式環境已開啟 `FREEDOM_COMMUNITY_DISCOVERY_ENABLED`、`FREEDOM_EMAIL_CODE_LOGIN_ENABLED`、`FREEDOM_AGENT_OBJECT_COMMUNITY_ENABLED`、`FREEDOM_EVENT_PARTICIPATION_ENABLED`、`FREEDOM_FIRST_PARTICIPATION_ENABLED`、`FREEDOM_SQUAD_OUTCOMES_ENABLED`、`FREEDOM_EVENT_OUTCOMES_ENABLED`；結帳、代發貨、AR、檢舉、私人 AI、社群認證、成就與商店延伸功能維持關閉，介面標示為預覽。

- 訪客物件牆：首頁對訪客列出近期公開活動、技能書 repo 與會員分享。分享須由分享者明確同意「公開列出」，每位分享者最多顯示三則；卡片顯示公會長（首位分享者）的顯示名稱、成員數、主題數與轉分享數，不公開討論內容。0.16.0 之前的分享不會自動列出：分享者會看到一次提示（列出最多三則待決定分享的標題），可一次同意或略過，之後也能逐則調整。分享撤下、檢舉成立或不再符合條件時，即從牆、`/s/<id>` 索引與 `/sitemap.xml` 移除。已列出的 `/s/<id>` 顯示同一行公會長與群組數字，未列出的頁面不顯示名稱。
- 預覽與索引：`/s/<id>` 與活動頁提供 Open Graph 與 Twitter 卡片。正式網域的 `/robots.txt` 允許內容頁並排除 API 與會員路徑，其他環境一律拒絕索引；`/sitemap.xml` 只列首頁、規則、隱私、公開活動與已列出的分享。
- 規則與隱私：`/rules`、`/privacy` 依目前開啟的功能說明規則與資料處理，`/terms` 轉址到 `/rules`。
- 信箱驗證碼：可用一次性信箱驗證碼登入或建立帳號，不需設定密碼。從分享或活動進入的會員可先加入群組、在討論區發文回覆或報名，再選主要公會。信箱尚未驗證的既有帳號用驗證碼登入會收到 409 `email_unverified_account`，請改用密碼登入或重設密碼。同一信箱的錯誤驗證碼 24 小時內最多 20 次，同一網路每小時最多送出 120 次驗證。
- 物件群組與討論區：首位分享者與主題作者會收到討論區新動態的站內通知；討論區依讀者的封鎖關係隱藏作者；討論內容只給有權查看該物件的會員。會員授權的 Agent 可用七項操作查看物件社群與討論、加入或退出群組、發表主題與回覆，`/agent.md` 會標出此站目前未開放的操作。
- 活動：時間標明台灣時間，檢視者時區不同時另列；未登入訪客在活動頁可從「登入報名」或訪客報名表旁的「會員登入」改用會員身分報名。
- 其他：公開名片可收訪客協助案件，由名片主人在私人收件匣處理（#1394）；會員兩步可到常用功能，管理員三步開啟工作區（#1407）；頁面工具、問路助手、技能書、分享與活動列表改為按需讀取（Hao0321，#1396–#1406）；訪客開啟入口不再產生 401；用戶端中途中斷的請求回 499，不記為 `server_error`；移除未使用的分享開關；發布工具可由 GitHub Environment secrets 安裝 LINE 與 Google 登入設定，開啟仍須另作旗標決定。

0.14.0 的深度優化（2026-12-23，已部署至 staging 與正式環境）不改對外 API、CLI、設定格式與既有資料結構：兩個連線池工廠都掛上 `error` 監聽，閒置連線中斷（例如 PostgreSQL 重啟）不再讓整個 API 行程結束；`transaction()` 與 `isolatedTransaction()` 合併為 [packages/db/transaction.ts](packages/db/transaction.ts) 的同一個生命週期，ROLLBACK 失敗時銷毀該連線並保留原始錯誤。Node 主機收到 SIGINT／SIGTERM 後依序停止接受新連線、等進行中的請求與回應後工作完成、關閉連線池一次再以 0 結束，25 秒內未完成才中斷剩餘連線並以 1 結束（[apps/platform-api/src/shutdown.ts](apps/platform-api/src/shutdown.ts)）。商店 manifest 匯入遇到 DNS／TLS／逾時或讀取中斷時回既有的 422 `manifest_fetch_failed`；商品照片、圖庫、供貨素材與商店外觀上傳在傳輸中斷時回 422 而非 500；管理員存取同步以 256 KiB 上限讀取外部回應。六種分享類型由單一 `SHARE_KINDS` 推導，分享專頁的讀取模型移入 `modules/shares`，九個公開頁面改用 [packages/shared/html.ts](packages/shared/html.ts) 的同一個 HTML 跳脫函式。會員入口啟動時只載入一種介面語言，其他語言在選用時才載入（本機量測：初始 JS 898,800 → 820,637 bytes，gzip 291,609 → 262,380 bytes）；MCP 工具的輸入驗證器與內建技能頁內容改為第一次使用時才建立。以上數字是本機量測；各環境實際執行的版本以 `/api/v1/health` 的 `version` 與發布收據為準。

0.15.0（2026-12-24，已部署至 staging 與正式環境）將「我的內容」改為每頁讀取六筆，伺服器先依本人、類型與狀態篩選。舊客戶端不帶分頁參數時仍可取得完整清單。首頁只讀取近期六場活動，展開推薦時才載入夥伴。遊戲貼文發布後若來源登記失敗，可只補記來源或保留貼文；作品公開同意會在取得鎖後重新核對版本。[LINE 圖文選單與通知](modules/line-channel/README.md)預設關閉，正式環境仍關閉。圖文選單包含六個入口，個人推播及指定名單廣播須由營運者核對同意、額度與收件人數後送出。這些功能仍需設定 LINE 頻道與真機驗收。

0.14.1（2026-12-24，已部署至 staging 與正式環境）是修補版，沒有新的 migration，也不改對外 API、CLI、設定格式與既有資料結構：公會目錄讀取失敗或未列出該公會時，分享社群仍可閱讀與操作，公會標籤改以純文字顯示原分類鍵；公開技能書頁的四個選用讀取（原作快取、GitHub 指標、探索、作者認領）失敗時仍回 200，並各記一行 `development_optional_read_failed`（只含讀取名稱，不含錯誤內容）；LINE 圖文選單 CLI 的錯誤訊息先遮蔽權杖、授權標頭與疑似憑證的長字串再限 200 字，網路錯誤在錯誤代碼格式正確時才附上代碼；「我的 Agent」「連接我的客戶端」「我的貢獻」補上預覽界線說明（尚未開放通用 Agent 執行授權、買家結帳與平台代收款；點閱與分享數不換成分數、XP、報酬或權限）；另修正三個程式碼掃描警示（公會區塊註冊表的字面值跳脫，以及兩個測試改用精確的網址與整行比對）。

技能書分享可從每本 100 則介紹擲骰子選文，再分享或複製介紹與連結；60 本技能各有功能示意圖，供介紹頁與分享縮圖使用。新增「上傳技能」私人 Agent 指令、60 分鐘一次性投稿授權，以及可撤銷的投稿專用 API 金鑰與 Node 客戶端。Agent 上傳後由本人預覽送出，公開介紹頁保留 GitHub 來源、固定版本與授權；公開的作品列在技能書架的「社群技能書」，不自動成為公會指定技能。詳見 [Agent 技能草稿上傳](./docs/development/agent-skill-upload.md) 與 [0.12 版本紀錄](./docs/releases/2026-09-23-agent-skill-sharing.md)。

歷史（2026-09-24 第一批）：新增 Mini 的 Local Workspace MCP、Hao 的 Editkin、Jason 的定位小書僮與 David 的巫師公會交誼廳，當時目錄 29 本。保留原作署名、版本與授權觀察，詳見 [四位作者技能書登錄](./docs/development/member-skill-registration.md)。

2026-09-24 第二批：加入綠豆、隊長、Yuri、阿軒哥哥的 8 個作品，目錄從 29 本增至 37 本；名片可修改社群顯示名稱，並選填男／女／外星人／AI。詳見 [社群原作技能書與名片更新](./docs/development/community-author-skills.md)。

2026-10-01：上架阿軒哥哥（阿軒割割）的 Open SEO Advisor，由成長與行銷公會指定，當時目錄 38 本技能書、44 個原作 repo 指引。

2026-10-01 第三批：會員以「手動登錄作品」登錄的 3 件作品（jasonlee(J太郎) 的自動 Podcast 剪輯與 AutoVtuber、小艾老師的 Coding Audit Harness）整理為社群技能書，目錄為 41 本技能書、47 個原作 repo 指引。詳見 [手動登錄作品整理為社群技能書](./docs/development/manual-work-skill-books.md)。

2026-10-20：依負責人指示，把 12 個已發布的會員分享 repo 整理為社群技能書，當時目錄為 53 本、59 個 repo 指引；署名保留會員自述的作者／維護／策展關係。詳見 [會員分享整理為社群技能書](./docs/development/member-shared-skill-books-2026-10-20.md)。

2026-11-03：再把 2 個新發布的會員分享 repo（ken-kk 的 Project Hub、Wilson 的台式英文抓蟲器）整理為社群技能書，目錄現為 55 本、61 個 repo 指引。台式英文抓蟲器依負責人指示，由 migration 198 綁定為管理員核准的自訂公會「語言學習與AI協作公會」的指定技能書。該 migration 已套用於 staging 與正式環境，沒有該公會的資料庫仍列在社群技能書。詳見 [2026-11-03 會員分享整理為社群技能書](./docs/development/member-shared-skill-books-2026-11-03.md)。

前版 0.9.7 修正 GitHub Star 權限錯誤提示，App 建立流程明確申請 Metadata 讀取，後台提供權限與 Repo 安裝入口。既有 App 仍需在 GitHub 補齊設定；站內連結成功不代表每個按星請求都已獲 GitHub 允許。

公開會員入口：<https://freetwai.com>；內部入口：<https://staging.freetwai.com>（Cloudflare Access 限定名單）。
0.16.0 已部署至 staging 與正式環境（2026-12-27 核對）：Worker 執行 main `a7828fcc6`，兩個環境均已套用至 migration 225（缺號 22）。上方現況快照保留當時的部署、功能狀態、R2／恢復限制及治理 pins。
[首次 Cloudflare 切換](docs/development/cloudflare-migration.md#14-切換後現況2026-09-25)、
[PostgreSQL 移植](docs/platform-plan/execution/unified-foundation/actual-migration-2026-10-04.md)及
[R2／恢復操作](docs/platform-plan/execution/unified-foundation/r2-recovery-retirement-2026-10-04.md)
保留各次有日期的歷史證據。下列開關以 2026-12-27 的環境設定為準。發布設定與實際啟用分開列示，驗收範圍另見各項紀錄。
目前工作順序以 Foundation Complete 收尾入口為準。

#252「搜尋社群內容」：沿用 PostgreSQL 即時讀取外部分享貼文、公開作品、技能書與活動，支援中文子串、類型與選填主題組合及游標分頁；不搜尋私訊或草稿；#193 原生短貼文與外部分享一樣只對同社群會員可見，標題取內文開頭、連到「社群分享」，不含留言或按讚。`FREEDOM_COMMUNITY_SEARCH_ENABLED=true` 才註冊入口，預設關閉，正式環境已開啟（2026-12-27 核對）。需要 migration 137，已套用於 staging 與正式環境。搜尋只投影原可讀內容，不回傳 email、線上參與連結或私人位置；作者／技能書維護者可補至多三個主題，寫入沿用 command、If-Match 與稽核。

#260 的[公開內容盤點及營運交接](docs/development/community-curation-handoff.md)保留 2026-10-08 的具日期觀察與原作者來源，不新增 CMS、不搬運私人內容或把合成互動當成真人回饋。正式新精選、作者同意、志工接待及營運更新仍未完成，不由文件或開源軟體授權推定。

#254「我的內容」直接聚合本人作品、開源投稿、活動與外部分享動態的原始狀態，不另建發布核心。一般作品可先存私人草稿、重新登入續寫，再本人確認分享給本社群會員；既有直接分享仍保留，外部連結不代表平台作品公開可索引。作品撤下後才可改寫，搜尋／書籤即時遵循原來源；既有合作需求保留當時已分享的作品標題，避免後續私人改稿外洩。投稿與活動沿用原編輯、公開、撤回及審核權限，推薦連結活動頁可公開閱讀、報名才需推薦連結。「我的內容」及分享選單中的入口預設關閉，`FREEDOM_PERSONAL_CONTENT_ENABLED=true` 才開啟，正式環境已開啟（2026-12-27 核對）。私人介面以會員及登入世代隔離，登出後的延遲回應不得帶入下一個工作階段。#193 原生草稿不在本案範圍。

私人關係（#318）與「我的內容」（#344）分別使用 `142_community_content_relations.sql`、`143_personal_content.sql`，接續照片（#359）的 migration 141，均已套用於 staging 與正式環境。書籤／追蹤需同時開啟 `FREEDOM_COMMUNITY_SEARCH_ENABLED` 與 `FREEDOM_COMMUNITY_RELATIONS_ENABLED`，兩者預設均關閉，正式環境均已開啟。本機瀏覽器伺服器對應使用 `FREEDOM_E2E_COMMUNITY_SEARCH=1`、`FREEDOM_E2E_COMMUNITY_RELATIONS=1`、`FREEDOM_E2E_PERSONAL_CONTENT=1`。

#255 在「我的名片」提供本人通知偏好：好友、小隊、活動及已啟用的追蹤更新可選即時提醒、站內摘要或不提醒，另有指定 IANA 時區的安靜時段與目前可存取頻道的靜音。設定以版本比對、同筆 command 重送與帳號隔離保存；只改提醒投影，不刪除原通知／聊天、不改已讀位置，也不授予來源權限。摘要與追蹤每次重查目前來源，活動快訊同樣遵循偏好與活動資格；必要權限、安全及交易提醒不被一般社群偏好停用。通知偏好預設關閉，`FREEDOM_NOTIFICATION_PREFERENCES_ENABLED=true` 才開啟，正式環境已開啟（2026-12-27 核對）。需要 migration 149，已套用於 staging 與正式環境。追蹤仍需搜尋與關係兩個 flags。Email 摘要因尚缺獲授權的摘要寄送環境與訂閱／寄送政策，明確顯示未啟用、預設未訂閱，不提供假寄送或訂閱成功。已整合 #410 的留言／按讚／小隊互動通知；Email 以外的全 Issue 驗收也仍未完成。既有交易郵件能力不授予摘要寄送權限。

#259「第一次參與」預設關閉，0.16.0 起 staging 與正式環境均已開啟（2026-12-27 核對）。`FREEDOM_FIRST_PARTICIPATION_ENABLED=true` 須同時啟用 `FREEDOM_PERSONAL_CONTENT_ENABLED`（與分享入口的旗標互相獨立）。需要 migration 152，已套用於 staging 與正式環境。合法快速加入公會後，可選原作品分享或所選公會原聊天室自我介紹；不用補做完整定位、綁 GitHub／AI 或加好友。只承認選擇後的原發布／訊息事實，私人草稿、點開頁面、舊作品及接待認領不算成果；原來源撤下或失去權限後不保留可讀標題／連結。

選擇、略過、停止提示及明確接待意願存於本人版本化中繼資料；原私人草稿仍從「我的內容」找回，不複製內容。接待需求僅供目前有原來源讀取權的同社群會員自願認領／釋放，停止即退出，不會自動私訊或加好友；私人合作需求數不給接待者。教學範例明示虛構。詳見 [會員 API](docs/development/member-api.md#optional-first-participation-259)。原驗證僅使用隔離合成資料。公開提問型別與原生貼文計入完成（未實作，也未改動 #193）、正式營運接待認領與經同意的真人新手試用仍未驗，不代表全項 #259 驗收。

#256 提供依目前活動權限下載的私人 ICS、自願開始提醒與 FIFO 候補。候補不自動報名；主辦者必須逐場明確設定正整數回覆分鐘數，截止不晚於開始時間，邀請仍須本人接受。名額計算包含已確認報名、短期訪客保留與有效邀請，降低容量時把較新的未接受邀請退回原排序。依本次產品決定，會員以 member ID、訪客以正規化 Email 各自去重，不憑自填 Email 推定兩者是同一人，也不宣稱真人身分驗證。只有已報名者可另行訂閱提醒；取消報名／活動停止尚未送出的提醒，寄件服務受理不代表送達，站內紀錄與報名都不代表出席。

`FREEDOM_EVENT_PARTICIPATION_ENABLED=true` 才開放 #256 入口，預設關閉。0.16.0 起 staging 與正式環境均已開啟（2026-12-27 核對）。既有報名流程也需要 migrations 153、178，均已套用於 staging 與正式環境。178 將實際抵扣的候補邀請與獨立報名 attempt 持久綁定，不憑 Email 回填邀請身分，也不能回退到忽略此綁定的 writer。Worker 啟用時需要可用的 `EMAIL.send`；既有每十分鐘排程做有界輪巡，不保證分鐘級提醒或補位精度，Node 入口不自動排程。ICS 使用固定 UID、UTC 與版本序號，但不是公開訂閱連結，也不自動更新已匯入的副本。私人管理憑證只由 Email 連結 fragment 交給限定 API header，不保存至瀏覽器 storage 或匯出到 ICS。實作、命令與狀態邊界見 [會員 API](./docs/development/member-api.md#event-calendar-reminders-and-waitlists-256)。本機隔離資料庫／瀏覽器與獨立 ICS parser 驗證未涵蓋正式寄送或 Apple／Google Calendar 實際匯入。

#257 活動精華／成果連結可在原活動集錦儲存自己的摘要草稿，明確選擇閱讀範圍與發布同意後，連結目前可閱讀的社群作品、技能書及真正的小隊成果；三者有詳細入口與返回原活動的連結。小隊成果由目前隊主本人撰寫、儲存私人草稿並明確發布，不把名冊、私人 Result、自填署名或 Going 回覆當成成果、出席、驗收或 XP。來源撤下或權限變更會停止顯示整份相依摘要、媒體與反向連結，不會退回成未綁定的公開照片。

`FREEDOM_SQUAD_OUTCOMES_ENABLED`、`FREEDOM_EVENT_OUTCOMES_ENABLED` 均預設關閉。0.16.0 起 staging 與正式環境均已開啟這兩項功能（2026-12-27 核對）。活動集錦媒體的 `FREEDOM_EVENT_HIGHLIGHT_ENABLED` 預設關閉，正式環境已開啟。活動成果連結必須同時啟用小隊成果，否則 runtime 拒絕不完整設定。既有媒體讀取仍使用 binding 表核對目前權限，需要 migrations 154、155，均已套用於 staging 與正式環境。關閉 flags 不會取消已存 binding 的隱私檢查；不可盲退到忽略 binding 的舊 source。匿名集錦只讀公開／推薦活動，不揭露公會或會員限定活動、圖片、封面與 metadata；目前仍有閱讀權限的會員使用受驗證媒體入口。撤下阻止後續讀取，不承諾收回已下載或外站快取的副本。API、限制與命令契約見 [member API](docs/development/member-api.md#event-highlights-and-published-squad-outcomes-257)。正式 #261 政策與需求驗收仍須另行確認。
#739 Short 預設關閉，正式環境已開啟（2026-12-27 核對）。Node 與 Worker 皆只在 `FREEDOM_SHORT_VIDEOS_ENABLED=true` 時開啟，Worker 對 `true`、`false` 以外的設定值回報設定錯誤。無 migration。同一個開關涵蓋以下影片分享功能。（1）動態選項多一個「Short」，把成員已分享、網址為 `youtube.com/shorts/<11 字元 id>` 的 YouTube 連結貼文以垂直滑動播放，社群分享頁與首頁時間軸都有；`/shorts/` 只是網址分類，不檢查也不宣稱影片比例。（2）每則 Short 可直接按讚、開啟留言面板、分享貼文連結、進入貼文選項與檢舉（檢舉另受 #251 開關控制），沿用原本的授權、撤回、隱藏與檢舉流程；回到分頁需重新確認列表後才繼續播放。（3）一般 YouTube 單支影片連結的貼文卡片可按「▶ 站內播放」才載入播放器，未按之前不連線 YouTube。（4）分享外部連結時，輸入網址即顯示辨識結果（Short／影片／非單支影片）。播放器一律由 `https://www.youtube-nocookie.com/embed/<id>` 以固定參數重建，開啟後 CSP 才多一項 `frame-src https://www.youtube-nocookie.com;`（付款交接頁與 `/admin` 不加）；沒有新增其他外部來源。原驗證未涵蓋真機或 Safari。

#251 檢舉與稽核案件預設關閉，`FREEDOM_MEMBER_REPORTING_ENABLED=true` 才開啟，正式環境仍關閉（2026-12-27 核對）。需要 migration 160，已套用於 staging 與正式環境。啟用後，會員只能檢舉當前可見內容、查看本人案件狀態；平台管理員依狀態與游標分頁，個別讀取當時的名片／私訊圖片證據，記錄處理理由與摘要。圖片收回後仍保留案件證據；撤銷管理權或 session 後拒絕讀取。#261 的規則、保存期限與申訴管道仍待核准。

#262 參與量測預設關閉，`FREEDOM_PARTICIPATION_METRICS_ENABLED=true` 才開啟，正式環境仍關閉（2026-12-27 核對）。需要 migration 159，已套用於 staging 與正式環境。啟用後只提供有權平台管理員讀取的唯讀報表，每次由權威資料重新計算，附 v3 指標定義，窗口未滿與樣本不足（少於 10）不顯示百分比；七日回訪限既有發布、留言與搜尋時間的參與代理，不讀會覆寫的 session last-seen，不宣稱涵蓋所有瀏覽。搜尋只記結果數與開啟的內容類型，不存查詢文字。目前沒有正式讀權與保存／退出政策，沒有真實 baseline；檢舉處理時間由 transition journal 計算兩個觀察窗口：48 小時內首次處理，以及 7 日內結案；兩者是觀察窗口，不是志工的服務水準目標。重複濫用尚無維護者定義，仍標為不可用。詳見 [會員 API](docs/development/member-api.md#participation-metrics-262)。

工坊夥伴名冊支援公開資料搜尋、公會篩選、加入日期／暱稱排序與緊湊列表；詳細技能和聯絡方式可展開。舊會員依開站日 2026/9/23 記錄，新會員保存實際加入時間。

名片可新增多個社群帳號或頻道，同平台也可重複加入；每筆獨立編輯、刪除及設定可見範圍，預設只有本人可見。詳見 [會員社群連結](./docs/development/member-social-links.md)。

頂欄右上角提供通知鈴（`NotificationBell`）與帳號選單（`SettingsMenu`：個人頁、入門指南、我的名片與帳號設定、語言、外觀主題、安裝與登出）；通知、公會閒聊、小隊閒聊、私人訊息與世界聊天由聊天面板及「我的 → 訊息」（`#messages`）開啟，並可從「探索」的功能搜尋找到，依當下成員資格開放；通知包含好友、小隊邀請、公會審核與任命結果。小隊邀請由受邀本人接受。早期導覽參考見 [會員設定與訊息](./docs/development/member-settings-messages.md)。

會員封鎖可阻止雙向私訊與好友邀請，保留本人歷史訊息與共同頻道；本人可管理私人封鎖名單。`FREEDOM_MEMBER_BLOCKING_ENABLED` 僅在精確值 `true` 時開放管理入口，預設關閉；正式環境已開啟（2026-12-27 核對）。需要 migration 136，已套用於 staging 與正式環境。即使旗標關閉也會保護已保存的封鎖。這是 #251 的封鎖切片，不含檢舉案件或政策核定。操作與回滾邊界見 [會員設定與訊息](./docs/development/member-settings-messages.md)及[通知與私訊服務](./docs/development/member-communications.md)。

工坊原創圖片貼圖與指定訊息回覆已部署至正式環境，公會、小隊、世界與私訊均可使用；重新載入後仍能讀取，未知傳送結果可用同一筆 key 重試。舊社群專案的採用對照、資料邊界、素材來源及部署步驟見 [社群設計與聊天升級](./docs/development/social-project-upgrade.md)。

社群活動支援每場專頁與會員專屬分享連結、分享報名統計、未來活動行事曆，以及公會限定／工坊會員／推薦連結公開／完全公開四種參與範圍。推薦連結公開活動在報名後才提供線上連結，並寄送參與資料到填寫的 Email；公開訪客報名需要可用的 `EMAIL` binding（Node 本機可注入 `eventEmailSender`）。活動海報支援直式與橫式 PNG／JPEG／WebP 原始圖片（20 MiB 以下），瀏覽器自動縮放壓縮到儲存上限 512 KiB，影片支援 MP4／WebM（20 MiB 以下）。會員名冊與私訊依最近兩分鐘的有效 session 活動顯示在線狀態，並列出可確認的上次上線時間（最近一次 session 活動）；沒有活動紀錄的舊 session 不推測。正式環境已部署活動與在線狀態功能，活動海報與影片的開關均已開啟（2026-12-27 核對）。

會員聊天使用右下常駐訊息泡泡；面板收合與切頁保留草稿及未知傳送操作，通知鈴獨立呈現通知。會員 Game Console 提供 headless 狀態，管理 console 仍留在 `/admin`；資料來源和更新間隔見 [會員 Game Console](./docs/development/game-console.md)。

各頁右上角提供想法、說明與編修入口；想法按頁面標記整理 GitHub Issue，站內發布使用會員自己的 GitHub 授權，手機世界聊天使用站內抽屜。權限與資料邊界見 [頁面工具與世界聊天](./docs/development/page-tools.md)。

會員入口以「動態」「探索」「公會」「自動化」「我的」五個空間組織（`PORTAL_PLACES`，手機使用可展開選單）：「探索」集中搜尋功能與夥伴、資源（技能書架，獨立提供已解鎖／未解鎖書目）、作品、活動、成果、服務檢視；「公會」整合公會目錄、公會管理、公會工具目錄（`#guilds/<guild_key>/tools/<tool_id>`，支援內建工具與獨立 iframe 工具，範本見 [templates/guild-tool](templates/guild-tool/README.md) 與 [modules/guild-tools](modules/guild-tools/)）及社群連結；「自動化」集中我的 Agent（`#automation/agent`，提供金鑰簽發與 `/agent.md`、`/api/v1/mcp` 指引）、私人工作與裝置／模型／工具連線；「我的」彙整個人頁、「我的貢獻」（`#me/credit`）、書籤與追蹤、設定、入門、訊息、聯絡人、小隊與訂單，平台管理者可由此開啟 `/admin`（公會與平台管理身分仍獨立驗證）。早期分類背景見 [全站導覽審查](./docs/development/workspace-ia-review.md)。

公會頁在該社群尚未由平台管理員切換前，仍依「主要與次要」「其他已加入」「未加入」分區。最上方最多三張：一個主要、兩個可自行設定的次要公會；新入會不會擠掉已選次要。管理員對該社群執行「分類與主力切換」之後，同一頁改為三類主力（社群架構開發、社群業務推廣、社群專業服務），每類至多一個、可以留空；次要公會不會自動升成主力。分類未定的公會顯示「分類整理中」，仍可加入與使用。卡片只列第一本入門技能，其餘收進公會技能書庫。已領取技能書在退出後保留，未解鎖書目仍可免費預覽。詳見 [公會分組與解鎖書架](./docs/development/guild-library-layout.md)。

公會長與專家各占一列，會長在上、專家在下；頭像、姓名與職稱一起呈現，手機版以精簡人物列保留閱讀寬度。技能書架使用小封面橫列，首頁與模組入口縮減裝飾圖和留白，完整介紹仍可展開閱讀。每個公會最多三位專家；後台可從啟用中的平台會員直接任命，未入會者會同時加入該公會並領取技能書，保留原主要公會與定位。專家標章不增加管理權限，詳見 [公會管理 API](./docs/development/platform-admin-api.md)。

歷史（2026-09-23 公會共作版）：加入活動與空間、光影光雕、人類圖研究所三個公會，當時 25 本技能書的一鍵分享與 Agent SKILL.md、公會指定技能標章、真實加星週／月榜，以及會長公告、技能負責人編輯與會長討論區。使用方式與資料邊界見 [公會共作與技能分享](./docs/development/guild-collaboration.md)。

前版新增 GitHub 真實 Stars／Forks／追蹤與更新指標、會員授權後直接加星／取消星星，以及後台 GitHub App 設定，詳見 [GitHub 連結與部署](./docs/development/github-social.md)。0.7 版包含會員頭像、當時 22 本專屬技能書插圖與原作者 Star 連結、任務／商品／小隊篩選，以及後台管理員任命。定位只保留一套流程，調整方向由「重新探索定位」進入。詳見 [0.7 操作與部署](./docs/development/member-toolkit.md)。既有共創與 Repo 指引見 [0.5 版本紀錄](./docs/releases/2026-09-23-collaboration-optimization.md)、[原計畫對照](./docs/development/plan-drift-2026-09-23.md) 與[網站／Agent 開發導覽](./docs/development/agent-development-guide.md)。

各產品模板已依 [九倉分工與串接方式](./docs/development/repository-integration.md) 獨立保存，透過固定版本的 API／SDK 共用中央會員與資料。

## AI 雙商店

「我有東西要賣」下載內部商店 MD；「我可以賣東西」挑商品後下載公開商店 MD。AI 整理商品、製作網站並引導各店申請金流，再由本人上傳成果、預覽確認歸檔。中央提供轉單、商店後台回報的兩筆付款記錄，以及人工出貨登記；不代收、不自動扣款、不追蹤物流。真人金流與各外部網站仍须另行驗收。詳見 [AI 雙商店規格](docs/development/supplier-retail-pricing.md)；下一位 Agent 先讀 [設計規劃與交接](docs/development/agent-shop-handoff.md)。

## 新人入口與會員交流

信箱驗證碼登入（`FREEDOM_EMAIL_CODE_LOGIN_ENABLED`）預設關閉，0.16.0 起 staging 與正式環境均已開啟（2026-12-27 核對），需要 migration 224。開啟後，可用信箱驗證碼或原密碼登入。從分享頁進入 `/#shares/<id>` 或從活動頁進入 `/events/<id>?app=1` 的會員，可先加入分享群組、討論或報名，再選主要公會。參與仍須本人操作，建立分享與公開列出分享各有獨立條件。詳見[註冊到首次使用](docs/development/registration-first-use.md)。

#249 訪客公開探索 **預設關閉**。0.16.0 起 staging 與正式環境均已開啟（2026-12-27 核對）。只有 `FREEDOM_COMMUNITY_DISCOVERY_ENABLED=true` 才啟用，Node 與 Worker 共用有效開關，`/api/v1/site` 回報 `community_discovery_enabled`。

- 首頁與 `/api/v1/public/community-discovery` 提供公開資源、會員作品、近期活動、活動回顧及會員服務，每類最多 3 筆。來源為既有技能書目錄及目前合法公開的 PostgreSQL 投影；不使用私人草稿、會員 API、聯絡方式或隱藏內容數量。作品卡不新增公開會員顯示名稱，既有投稿 API 投影不變；資源保留原作來源，活動與服務沿用已公開的名稱。真實零內容與來源暫時不可用分開顯示，單一來源失敗不抹除其他內容，訪客可重試。
- 保留原 Logo、三主題、登入／註冊、密碼重設與頁面工具。先探索不要求帳號；加入後只返回仍合法公開的同站內容，不新增強制定位。`return_to` 僅接受既有內容路徑，不接受外站、query、hash、推薦碼或 token；內容已撤銷或無法確認時，保留已建立的帳號並提示原因。

#230 私訊圖片 **預設關閉**，正式環境已開啟（2026-12-27 核對）。只限 1:1 私訊、每則 1 張、JPEG／PNG／WebP、輸入 2 MiB 以下，伺服器重新輸出 WebP 並移除 EXIF 等中繼資料，最長邊 1920 px、不放大。走既有網域媒體 Asset 管線（purpose `member.message-image`，需要 migration 139，已套用於 staging 與正式環境），讀取只有該則訊息的雙方，第三人、跨社群或撤權一律 404，不產生公開或簽章網址。Worker 開關 `FREEDOM_MESSAGE_IMAGE_ENABLED="true"`（須有 `MEDIA`、`IMAGES`）或 Node 注入兩個媒體 port，決定 `/api/v1/site` 的 `message_images_enabled` 與圖片路由是否安裝；未安裝時為 false／404。新上傳還需要營運設定 `domain_media_storage_policy` 的 `member.message-image` 為非 `legacy` 模式（建議 `r2_only`）、有效政策 revision、至少 1 MiB 保留容量及允許保存；未符合時新上傳回 503，site 的安裝旗標不變。停止新保存不撤銷仍具讀取權的既有圖片，也不清除未知結果。保存期限、孤兒草稿與刪除規則見 [訊息圖片 Asset](modules/assets/message-image.md)：本變更不啟用任何清理排程，沿既有會員封鎖阻擋新上傳／重播／傳送並保留歷史讀取；不新增檢舉。原驗證僅涵蓋本機與 Miniflare R2，未涵蓋遠端 Workers／R2 驗收。
- 訪客公開探索的公開摘要、詳頁及媒體讀取使用目前狀態與作者權限，啟用時採 `no-store` 並在既有 domain reader 前後核對。首頁及活動頁重新可見時先清除舊資料再查詢。僅在啟用時，服務、回顧及公開技能介紹的唯讀 HTML 注入同站外部 script：`pagehide` 清除內容與 OG，`pageshow` 的 `persisted` 返回重新讀取，避免 bfcache 還原已撤銷內容；不因 `focus`／`visibilitychange` 重載或丟失捲動，不放寬 CSP。關閉時不注入，保留既有 HTML 與登入連結。
- 訪客公開探索啟用時，活動與回顧探索只列 `open`；既有推薦連結活動的未列出 metadata／報名流程不轉為公開探索或可索引內容。關閉時保留既有活動回顧「各種可見範圍的已結束活動」公開描述政策，不把它誤稱為全站 `open-only`。

正式環境已簡化作品分享與開源投稿。一般作品只需名稱與介紹，作品連結選填；開源工具直接填表、預覽、本人確認公開，不必操作 Agent 或貼 JSON。公開失敗保留可修改的私人草稿。流程與 AI 共創社群電商後續規劃見 [簡單分享作品與投稿工具](docs/development/simple-work-sharing.md)。

正式環境已提供「工坊誌」會員名片模板，以自由工坊配色自動帶入頭像、姓名、公會與精選專長；開啟分享後提供可撤銷的 QR Code 與 PNG 下載。接續 PR #86 的電子名片功能，設計畫面、隱私邊界與驗證見 [工坊誌會員名片](docs/development/member-editorial-card.md)。

新會員須先選擇主要公會並領取該公會技能書，會員功能才會開放；定位測驗可稍後補做。我的名片可開啟可撤銷的分享連結。首頁與名片會推薦一位工坊夥伴，並提供好友名單、公會主題篩選，以及每日公會目錄分析。詳見 [新人入口與會員交流](docs/development/member-connections.md)。

註冊只需 Email 與密碼，顯示名稱選填；訪客可先預覽免費資源。加入公會後，首頁直接提供已領技能書、公會聊天室與任務／作品入口。控制台與訊息頁只顯示選定的對話，保留草稿，並自動帶入新訊息。詳見 [簡約會員體驗](docs/development/calm-member-experience.md)。

## 啟動本機版本

需要 Node.js 24 與 Docker Compose。先確認 `127.0.0.1:54339` 由本專案 [compose.yaml](compose.yaml) 的隔離開發 PostgreSQL 使用，沒有轉送到其他環境。`demo` 會執行 migration 與 seed，請在同一個終端明確覆寫 `DATABASE_URL`；`NODE_ENV` 不是隔離保護，不要改成 `development` 來操作 staging／production。

```sh
npm ci
export DATABASE_URL='postgresql://freedom_local:local-development-only@127.0.0.1:54339/freedom_local'
npm run demo
```

開啟 <http://127.0.0.1:4310>。示範帳號為 `maker@local.test`、`reviewer@local.test`、`client@local.test`，共用示範密碼 `freedom-local-demo`。

操作方式、架構位置與重跑檢查見 [本機運行手冊](./docs/development/local-runtime.md)；筆電／手機入口見 [Staging＋Access 佈署清單](./docs/development/staging-access-deploy.md)；已完成範圍與驗證見 [模組版本紀錄](./docs/releases/2026-09-23-modules-preview.md)。舊版工作認領、交付驗收與合作流程保留。供貨與合作流程仍屬會員內部預覽，供貨回應屬演練，尚無正式結帳；示範收款紀錄不代表真實收入或銀行核實。

靜態建置快取（#322）：Worker 與 Node 對直接命中的 GET／HEAD（200、206、304）共用快取規則。`/assets/` 下含 8 字元 base64url 雜湊的建置檔與目錄內符合雜湊及格式的 WebP 貼圖回 `public, max-age=31536000, immutable`；品牌圖示、`/favicon.ico`、指定美術與遊戲圖片、日誌 PNG 與 WebP 回 `public, max-age=3600, stale-while-revalidate=86400`，`/manifest.webmanifest` 回 `public, no-cache`。HTML／SPA shell、舊貼圖圖集、安裝檔、404 與缺檔 fallback 保持 `no-store`。只在 Worker：五個固定入口腳本（含 `/assets/storefront-variants.js`）及根目錄、`/journal-assets/`、`/guild-tool/v2/`、`/agent/sdk/v1/` 下固定檔名的 JS／CSS 回 `public, no-cache`，以 ETag 回 304（Node 仍為 `no-store`）；HTML 保留 `no-transform`，由 Worker 依瀏覽器原本的 `Accept-Encoding` 以 br 或 gzip 壓縮並加 `Vary: Accept-Encoding`。API 快取規則、CSP、nosniff 與 Referrer-Policy 不變。

## 完整計畫與營運驗證

Freedom Platform 是社群的接點、共同資料庫、核心 codebase 協作索引、工作／商業事實帳本與狀態機。Discord 承接討論與讀書會，LINE 承接即時聯絡，GitHub 承接程式版本與 PR；money 的權威事實留在 Seller 的 provider／bank，客戶 raw data 留在 client／Squad storage，平台只保存必要的 ref、digest 與 fact。

現行推進：**2026-10-01 整合 Issue #42，選主要公會（定位測驗可稍後補做）、Repo 技能書與公開會員 Beta。** 2026-09-23 起曾以封閉式新人定位為入口。 2026-09-24：加入 AI 開發或 AI 導入與驗證公會取得技能開發資格，加入平台開發公會取得平台開發資格，離會即撤銷；GitHub OAuth、App 安裝與細範圍 key 分開驗證。見[公會開發資格](./docs/development/guild-development-access.md)，計畫對齊、逐頁稽核與驗證見 [2026-09-24 全站整合報告](./docs/development/audit-2026-09-24.md)。 完整架構保留，不把未來案源當報酬，不預設核心補位。第一筆真實合作與收款仍待真人證據，見 [首批營運驗證](./docs/development/operating-validation.md)。

先讀 [低維運互惠運作契約](./docs/platform-plan/12-low-ops-mutual-benefit.md) 與 [現況紀錄](./docs/platform-plan/09-handoff-record.md)。[2026-09-19 變更說明](./CHANGES-2026-09-19.md) 與當日 verification 保留作歷史紀錄；本次實跑結果以新版本紀錄為準。

第一次接觸專案，可先讀兩份白話敘事：

- [成員與 Agent 的一天](./docs/platform-plan/10-member-agent-narrative.md)：從真實求助、共同成果與合法重用，看見三種參與模式及實益如何形成。
- [管理者與 Agent 的一天](./docs/platform-plan/11-operator-agent-narrative.md)：從五人核心團隊、委派、A4、labels、事故處理與 Foundation Day 1，看見平台如何運作。

完整入口是 [`docs/platform-plan/README.md`](./docs/platform-plan/README.md)；現況、未建立事實與驗證方式見 [`docs/platform-plan/09-handoff-record.md`](./docs/platform-plan/09-handoff-record.md)。Foundation Day 1 依 `08 §13` 一次建立 O1／O2 與 production／staging 地基，之後依技術依賴推進階段 1A 契約凍結、1B 全形狀 skeleton、1C 真實 sandbox 接線與 2 垂直細節及發布成熟度。

規格涵蓋：

- 八個使用者模組、五個 operating cores，以及唯一 module seams。
- 縱向 Guild、橫向 Squad、Runner → Strategist → Master 與可交接 Officer。
- 五人核心團隊、AI review、成員 A4、Ted 三類 A4 與 evidence labels。
- 開源 Skill、商品 QC、AI 軟體商品化、專業服務與 Opportunity。
- 單一 Seller checkout、Supplier 承諾、seller-owned collection 與 bounded settlement。
- 56 packages、9 repos、12 runtimes／consumers、contracts、tests 與完整交付計畫。

文件中的 adopted／decided 只表示設計已納入現行 baseline，不表示功能已上線。Machine-readable contracts 在階段 1A 凍結，並於後續階段實作、取得驗證 evidence 後，才可能成為可發布的 production contract。

## 一起開發

會員可從「一起開發」找到專案缺少的角色，讀取 GitHub Issues、複製給 Agent 的任務說明，再由維護者審查 PR。詳見 [共創與貢獻紀錄](docs/development/co-creation.md)。示範 repo：[Hao 的 video-autopilot-kit（已退休）](https://github.com/Hao0321/video-autopilot-kit)。

會員註冊只填一個 Email；登入信箱即聯絡信箱，公開範圍於名片多選設定。目前有 20 個內建公會，包含最初 12 個職業公會、資安／音樂創作與 MV／廣告攝影與影片、活動與空間／光影光雕／人類圖研究所，以及小遊戲與 AR 互動公會，另可加入已核准的自訂公會；公會長未任命時如實顯示待任命。

首頁以「＋分享」為主按鈕，另有小型「分享自由工坊」及個人貢獻摘要連結。在「找功能」可從會員首頁下一項開啟「我的貢獻」，也能搜尋舊名「推廣排行榜」。

頂欄工具列（`workspace-topbar`）的單一「＋分享」入口（`ShareBoxLauncher`／`ShareBox`，位於 [apps/portal-web/src/share/ShareBox.tsx](apps/portal-web/src/share/ShareBox.tsx)）開啟統一分享對話框，整合「網址」預覽分享、「貼文」發布（經 `/api/v1/social-posts/notes` 與 `/api/v1/shares`）、「作品」與「種類」選單（供貨／商店／活動／服務／開源／找人合作／共創邀請），並保留原有下游表單的來源、授權、本人公開同意與雙方合作隱私邊界。

伺服器端以 `shares`、`share_endorsements`、`share_reports` 與只增不減的 `share_credit_events` 貢獻帳本（[migrations/204_shares.sql](migrations/204_shares.sql)、設計邊界見 [modules/shares/README.md](modules/shares/README.md)）保存公開分享物件與真實歸因貢獻，會員可在「我的 → 我的貢獻」（`#me/credit`，會員摘要 `GET /api/v1/me/credit?view=summary` 按貢獻類型及角色加總，有效點閱按分享分日計算）及分享專頁（`/s/:share_id`、`#shares/:share_id`）查看成果、認領原作或檢舉。對話框切換與重試以工作階段記憶體草稿（`share-draft:<userId>`）、`client.sessionGeneration` 世代隔離與 `Idempotency-Key` 保護避免錯置下一位會員或重複寫入。

0.14.0 把分享物件當成社群的主體（migrations 217、218）：會員分享的活動、Repo、遊戲或商品就是一個物件，第一位分享者是該物件的公會長。同社群會員可在分享專頁（`#shares/:share_id`）加入或退出物件群組，並在物件討論區發主題與一層回覆；作者或公會長可移除貼文（保留原列），每位會員每個台北日最多 100 則。物件不必存在平台上：站外連結可由第一位分享者標示為活動、遊戲或商品（`link_type`，設定後不可更改），原本在平台上的類型與資料維持不變。物件可由其公會長歸入一個公會（`POST /api/v1/shares/:share_id/category`），該公會的現任公會長只能把它移出；「探索」首頁（`#explore`）與各公會頁以 `GET /api/v1/shares?type=&guild_key=` 列出物件。主體仍是物件：貢獻帳本以物件記帳，不隨公會移動。既有回應只新增欄位（分享專頁的 `object_type`、`link_type`，列表項目的 `object_type`、`guild_key`），Agent 分享輸入新增選填的 `link_type`。既有公會、小隊與公會長任命照舊保留。migrations 217、218 已套用於 staging 與正式環境。詳見 [modules/shares/README.md](modules/shares/README.md)。

會員 Agent 的物件社群操作預設關閉，0.16.0 起 staging 與正式環境均已開啟（2026-12-27 核對）。啟用 `FREEDOM_AGENT_OBJECT_COMMUNITY_ENABLED=true` 後，既有與新金鑰依勾選的權限使用七項操作。會員提供可見物件的 `share_id` 後，Agent 可查看社群、主題與回覆（`read`）、加入或退出群組（`react`）、發表主題或回覆（`share`）。分享清單仍限本人。群組名單、分類和移除貼文只開放會員本人操作。檢舉下架的物件無法操作。討論內容限可查看物件的會員閱讀，雙向封鎖會隱藏對方的貼文，瀏覽器與 Agent 都適用。主題與回覆合計每位會員每個台北日最多 100 則，另計入每把金鑰每日 20 件公開發布額度，加入與退出共用每日 100 次回應額度（兩項金鑰額度皆以 UTC 計）。詳見[物件社群操作](docs/development/build-on-freedom.md#物件群組與討論區)。

0.14.0 新增 LINE 官方帳號入口（[modules/line-channel](modules/line-channel/README.md)、migration 219），預設關閉，正式環境仍關閉（2026-12-27 核對）。Node 與 Worker 都只在 `FREEDOM_LINE_ENABLED` 為精確值 `true` 且設定 `LINE_LOGIN_CHANNEL_ID`、`LINE_LIFF_ID` 時啟用；關閉時六條 LINE API 一律回 404，`/api/v1/site` 的 `line_enabled` 為 false。LIFF 入口 `/liff` 把經 LINE 端點驗證的 ID token 換成與密碼登入相同的會員工作階段（兩步驟驗證照常），之後整個會員入口直接在 LINE 內使用；只有 `/liff` 的 CSP 允許 LINE SDK 來源。LINE 身分只能由本人以平台密碼連結，不會建立帳號或匯入 LINE 個人資料，可在帳號設定的「帳號與安全」解除。Messaging webhook（`POST /api/v1/line/webhook`，另需 `LINE_MESSAGING_CHANNEL_SECRET`）驗證 `x-line-signature`、以事件 ID 去重，只在一對一聊天的加入好友與文字訊息回覆入口連結（回覆另需 `LINE_MESSAGING_CHANNEL_ACCESS_TOKEN`），群組與多人聊天室不回覆。圖文選單六格對應「動態／探索／公會／自動化／我的」與「分享」；`node scripts/line-rich-menu.mjs` 預設只列出計畫，加 `--apply` 才呼叫 LINE。LINE 官方帳號、Login channel 與 LIFF app 須由營運者在 LINE 後台建立；真實 LINE App 內的 LIFF、webhook 投遞與圖文選單套用都尚未驗證。migration 219 已套用於 staging 與正式環境。旗標關閉時不讀寫 LINE 資料。

## 授權 / License

本倉 FreeTWAI 原創程式與相關文件（包含 `packages/skill-upload-client` 上傳工具）採用 [MIT License](LICENSE)。MIT 允許商業使用、修改、再散布與銷售軟體副本；請保留著作權及許可聲明。

授權範圍如下；這是材料範圍說明，不修改 MIT 條文：

- 第三方程式、依賴、匯入內容與各自的 LICENSE／NOTICE／來源署名維持原授權，不因根目錄 MIT 而被重新授權。例如 [名片工具授權](apps/portal-web/public/licenses/member-card/)及 [MindAR 授權](modules/community-ar/vendor/MindAR-LICENSE.txt)均保留。
- 品牌名稱、商標、Logo、圖片及插畫素材不在這次 MIT 授權範圍內。既有個別授權仍適用；沒有個別授權的素材，使用前須另取得權利人的許可。本授權不授予品牌背書或官方身分。
- 「FreeTWAI contributors」是對本專案貢獻者的集合稱呼，不表示成立法人或移轉著作權；各作者保有其原有權利，既有作者署名與 Git 歷史均保留。

The MIT license covers original FreeTWAI software and its associated documentation, including the skill-upload client. Third-party materials retain their existing licenses and notices. Branding, trademarks, logos, images and illustrations are excluded from this new grant; any existing separate licenses remain applicable. Each contributor retains their copyright.
