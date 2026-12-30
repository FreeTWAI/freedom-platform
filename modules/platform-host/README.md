# platform-host

API 主機支援：環境讀取、會員 request context、session cookie、診斷、readiness 與 Node／Worker 共用靜態資產判斷。

同一個 Worker isolate 依 bindings 物件重用 Hono 應用、runtime 與已安裝的資產服務。變更綁定或變數時，主機須提供新的物件。
每個 API 請求各自建立 PostgreSQL 連線池與回應後工作佇列，按需建立私人 AI 連接埠與 Access 驗證器。共用服務透過請求範圍取得當次連線池，主機等回應後工作結束或逾時再關閉連線池。

## 負責範圍與相依

以同目錄 `freedom.module.json` 的 `owned_paths` 為來源歸屬清單；現有實作維持原路徑。對外入口列於 `public_exports`，相依模組為 `command-core`, `member-card`, `shared`。

這裡不宣告新的業務端點或權限。Hono 應用組合與各領域 routes 保留各自責任；`module-context.ts` 沿用 identity-membership 與資料庫的現有權限。

這份 descriptor 用於貢獻導航、context 與測試影響選取；它不會註冊路由、授予權限、啟用功能旗標或部署服務。既有重疊歸屬保留，讓組合入口與領域測試仍能被選到。它也不是租戶的 runtime module-registry、import 隔離或完整行為驗證。

## 提交變更

1. 先讀上述 instructions 與實際服務契約；只修改這次功能需要的檔案。
2. 新來源檔須加入正確 `owned_paths`；專屬目錄可用 `/**`。新增跨模組使用時更新 `dependencies`，不要以全站萬用路徑取代責任範圍。
3. 沿用既有 session、CSRF、目前權限與版本檢查。新增頁面或 API 仍需在應用組合入口明確接線。
4. 從 repo root 執行 `node scripts/freedom.mjs prepare --base-ref origin/main --scope platform-host`，讀完本次 context；執行 descriptor 檢查、相關測試及 `npm run typecheck`，在 PR 記錄實際結果與未驗項。保留既有 `runtime.full` 與適用的 UI 驗證。
