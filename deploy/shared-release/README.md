# 共用發布入口

## 2026-12-29 起由維護者選版發布

推送、PR 與合併不會啟動主站建置或部署。Verify、CodeQL 與目錄測試按需手動啟動。CodeQL 另保留每週排程。完整瀏覽器與資料庫測試可在本機使用隔離的測試資料庫執行。

1. 在 GitHub Actions 選 main，分別啟動 [Verify](https://github.com/FreeTWAI/freedom-platform/actions/workflows/verify.yml) 和 [CodeQL](https://github.com/FreeTWAI/freedom-platform/actions/workflows/codeql.yml)。亦可在本倉執行下列命令。

   ```sh
   gh workflow run verify.yml --ref main
   gh workflow run codeql.yml --ref main
   ```

   確認兩個工作通過且對應同一個完整 SHA。若中間有合併，請對齊版本重跑。新版本採用手動執行紀錄，既有版本仍可核對早期 push 紀錄。相同提交的同一工作以最新一次為準。排程和 PR 的執行紀錄不列入發布證據。
2. 在 GitHub Actions 的 Shared release 選 main，填入該 SHA，使用 `target=staging-next`、`mode=deploy-pair`。這會先發布測試站，同一次執行驗證成功後才發布正式站。需要分開操作或復原時，見下方手動處理說明。
3. 檢查兩個環境的收據、正式站 `/api/v1/health` 的 `release_sha` 和改動的公開頁面。遇到未結清的部署先讀回狀態。不可取消執行中的遷移或備份。

成對發布仍須 `AUTO_RELEASE_ENABLED=true` 與各環境的發布許可。每日獨立備份不變。

## 既有發布紀錄

2026-11-09 06:23 UTC：兩環境發布 `bb6c34e6`，正式站 handoff 已讀回確認

本版包含 26 個公會獨立 Repo／啟動台、管理入口修正及封存備份復原。兩環境使用
`ghcr.io/freetwai/freedom-release-operator@sha256:35e00dfc8825aae30401dfe8ccafba4497656ba0f5b7d0d2ec366aba79cebca6`；
[映像建置與獨立下載](https://github.com/FreeTWAI/freedom-platform/actions/runs/42569944199)及相同 main 的 Verify／CodeQL 均通過。
[staging 42570289981](https://github.com/FreeTWAI/freedom-platform/actions/runs/42570289981) 五階段成功，並以
`archive_restored_after_readback` 結清原備份 `42478984577` 的未確認封存；沒有重新擷取或上傳備份。

[正式發布 42571667515](https://github.com/FreeTWAI/freedom-platform/actions/runs/42571667515) 部署與 health 回報通過，
最後租約清理以 `release_lease_cleanup_failed`／`heartbeat_timeout` 失敗。
[handoff 42572538017](https://github.com/FreeTWAI/freedom-platform/actions/runs/42572538017) 已核對相同來源、映像及設定，
以 `alreadySettled=true` 確認原 handoff 已存在，沒有重做 migration、部署或備份，也沒有建立新 Deployment。
原 workflow／Deployment `7648272460` 保留 failure，不改寫成完整發布成功。
06:25–06:26 UTC 的正式站匿名 Chromium（390×844）實測已通過 26／26 公會啟動台與返回原生技能書面板；
四張代表截圖另有實際檢視，登入後私人操作未在這輪驗收。
完整 SHA、設定摘要、artifact 雜湊與驗收範圍見[11/09 收據](../../docs/platform-plan/execution/unified-foundation/rollout-main-bb6c34e6-2026-11-09.json)。
#1312 隨後合併為 `42bef764`，06:30 UTC 的 main CI／自動發布仍待完成；上面的 live 觀察綁定 `bb6c34e6`。
以下日期段落保留當時觀察；日常操作仍使用下方既有自動與手動入口。

2026-10-30 08:25 UTC 歷史：兩環境已部署 d026ba76／schema196，staging 舊 handoff 已結清

兩環境現為 `d026ba76a4fb2c289cfb456dea68676f03f7bd30`／schema196；[staging 41023423825](https://github.com/FreeTWAI/freedom-platform/actions/runs/41023423825) 與[正式站 41025042462](https://github.com/FreeTWAI/freedom-platform/actions/runs/41025042462) 的 preflight、migration、deploy、health、handoff 五階段均通過，皆為 `release_confirmed`，Deployment 7433524819／7433758011 均為 success。正式站 handoff 沒有失鎖；08:24 UTC 公開 health 為 `ok`、同 SHA。

10/29 staging `5d662e6e` 的失鎖已透過 hosted `mode=handoff` 結清：[41022455441](https://github.com/FreeTWAI/freedom-platform/actions/runs/41022455441) 在 R2 `chain_record` 讀取、任何寫入前報 `release_lease_lost`；相同輸入重試 [41023132536](https://github.com/FreeTWAI/freedom-platform/actions/runs/41023132536) 回傳 `reconciled`／`handoff_reconciled`。原 run 40853952665 與 Deployment 7409321089 保留 failure，不改寫為成功。

工具映像 `ghcr.io/freetwai/freedom-release-operator@sha256:d075c12427c42d69ae52a5beb232841f8f3529dcce36ba34d2f4088d53bc292c` 由同一 main 建置（[41022144027](https://github.com/FreeTWAI/freedom-platform/actions/runs/41022144027)），已安裝於兩環境；main Verify 41017154345／CodeQL 41017154341 均成功。設定僅將 `migrationProfile.last` 由194調至196：staging-next 07:58 UTC config hash 為 `1de2e24870366cc259f1950a597ebd9f4b67b3e98f8f494521ce4cc199bdf789`，next 08:13 UTC 為 `9dd4bfdb5ece5984aeb57518afbab8901aa87f055a8938a5eb52da7dddfa075d`。

Migration195 活動幫手與196私人自記小任務已在兩環境套用為資料表；不啟用新旗標或功能，其他 pins 與旗標未變。本次沒有備份，也不要求發布備份。租約中斷根因仍未知，由 [#1193](https://github.com/FreeTWAI/freedom-platform/pull/1193) 增加診斷；真人會員旅程與原168項未驗狀態維持。完整來源、artifact digest、復原及發布收據見[本次觀察](../../docs/platform-plan/execution/unified-foundation/rollout-main-d026ba76-2026-10-30.json)。

2026-10-29 10:19 UTC 歷史（當時待結清；已由上方10/30收據接續）：產品 `5d662e6e` 的 main CI 已成功；[staging 40853952665](https://github.com/FreeTWAI/freedom-platform/actions/runs/40853952665) 回報部署與 health 通過，最後 handoff 失去 lease，workflow／Deployment 仍為 failure。journal 尚未持鎖讀回，未重送部署；正式站仍是健康的 `5c4bf56d`／schema194。
復原 [#1173](https://github.com/FreeTWAI/freedom-platform/pull/1173) 的 source 修正與 CI 已完成，仍待獨立正式核准、合併與新映像驗證／安裝。之後優先結清這筆 staging handoff，再取得同 source／image 的成功 staging 發布收據，才接續正式站。設定 hash、映像 pins 與旗標本輪未變；租約中斷根因未確認。見[完整收據與下一步](../../docs/platform-plan/execution/unified-foundation/rollout-main-5d662e6e-2026-10-29.json)。

一般程式發布使用 `releaseKind: independent`：preflight → migration（無待執行 SQL 時唯讀確認；有則走已核准交易）→ deploy → health → handoff。
不等待日常備份、不執行發布前後的 dump／遠端讀回／隔離還原，也不需要備份 DB 憑證。
日常 `Shared backup` 保留每日 **05:43 UTC**、完整備份／讀回／還原／清理與獨立收據。
GitHub 版本歷史只保存程式，不能當作資料庫備份。

## 歷史設計（2026-12-29 退役，僅供舊收據查核）

### 已核准 PR 的自動合併佇列

只有 auto-merge 時，strict required checks 仍會在 main 前進後把其他 PR 擋在
`BEHIND`；GitHub 原生 merge queue 會針對最新 main 與佇列前方 PR 建立合併候選、
驗證後再合併，不需作者逐次更新分支。Verify 與 CodeQL 都須接收
`merge_group: checks_requested`；缺任一必要檢查就不能啟用佇列。

首次安裝順序：先讓兩份 workflow 經 CODEOWNER 審查、合併並通過 main CI，再於
main ruleset 啟用 merge queue，保留原本的獨立審查、CODEOWNERS、最新推送核准、
討論解決、App-bound verify／CodeQL 與零 bypass。初始設定使用 `MERGE`、
`ALLGREEN`、同時建置1個候選、每批合併1支、最低1支、等待0分鐘，必要檢查
逾時設為240分鐘（包含既有完整 CI 的排隊時間）。失敗或衝突退出佇列後須處理原因，
不自動核准、不刪除檢查，也不反覆重送未知失敗。

2026-11-12 決策選用下方明確的人工作業 `mode=deploy-pair` 作為佇列後的發布入口；
排程保留 best-effort 補查，不能承諾無人值守發布。此實作仍需 review、合併與 hosted 驗收。
GitHub merge queue 的 main push／後續 workflow_run 可能由
`github-merge-queue[bot]`（ID `118344674`）發起；它不在四位維護者發布名單。
這個精確 bot 的完成通知不啟動發布工作，由真正的維護者明確派發兩站發布；不把 bot 加入
一般發布、人工重跑或恢復的授權名單。佇列設定仍須另行安裝並讀回核對，新增 cron
不代表已啟用 merge queue，也不取代獨立正式核准。

驗收需有真實 merge-group 的 verify／CodeQL 成功及 resulting main merge 紀錄。
本段是待安裝設定，並非已啟用聲明；自動發布仍由下方獨立開關與兩站收據控制。
參考 [GitHub merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue)。

### main 的兩站發布

Repository variable `AUTO_RELEASE_ENABLED` 只有精確值 `true` 才開啟自動發布；
未設定或任何其他值都關閉自動化。這是事故停止開關，限制 `workflow_run`、`schedule` 及
明確的 `workflow_dispatch mode=deploy-pair` 准入；既有手動 `plan`／`check`／`deploy`／`handoff`
不受此開關影響。各 Environment 的 `RELEASE_ENABLED` 仍控制發布執行。
GitHub expression 的字串比較不分大小寫，因此 controller 在准入及每站執行前另以
原始值做精確比對；`TRUE`／`True`／含空白或未設定都不能啟動自動發布。

`Shared release` 接收 main push 的 Verify／CodeQL 完成通知，重新查證同一個完整
source SHA 最新的兩個 main CI run 全部成功，才自動執行 `staging-next`；staging
完整五階段及公開收據上傳成功後，自動執行 `next`。兩環境使用同一 source SHA
及已安裝的相同 operator digest，不需人手點兩次 Run workflow。PR／fork 的 CI
不會觸發發布；CI 尚未齊備時只留下 skip 收據，不取得環境憑證。

`Shared release` 另於每小時第 7、17、27、37、47、57 分鐘補查。`schedule` 同樣受
`AUTO_RELEASE_ENABLED` 控制，共用原 concurrency，不增加寫入權限。准入先向 GitHub
選目前 main 的完整 SHA，查其最新 push Verify／CodeQL；執行工作只使用准入輸出，
重新驗證來源、兩項 CI、實際 schedule run 及四位維護者的目前 repo write 權限。
選版期間 main 前進就略過，等下一次補查；已開始 staging 後仍以同 SHA 完成 production。

這能補接遺失的完成通知、唯讀准入暫時失敗，或兩項 CI 完成後才開啟開關的情況。
CI 不成功（尚在跑、缺少或失敗）均不發布，也不自動重跑 CI。兩站最新部署必須已有
success；失敗／不明結果、另一 attempt 的同 SHA staging 都停止，沿用既有人工讀回
與 handoff／migration recovery。排程不把對帳收據當作新的完整 staging 收據。
原 workflow_run 的已驗 handoff 接續能力不變。

正常操作先核准最終版本並依當時已安裝的規則合併，等待 resulting main 的精確 CI；
需要維護者發布時使用下方 paired dispatch。佇列尚須另行安裝與驗收，不能推定 bot 的
合併會自動完成兩站發布；執行本身不需要聊天室或個人電腦常駐。變更 PR 仍可能使舊 review
失效。異常看 Actions Summary、原 run 與公開 receipt，先查明再恢復，不靠反覆重送。
GitHub 的 [schedule](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
可能延遲或漏跑，公開 repo 久未活動也可能停排程；這是定期補查，不是十分鐘內必達。
實際排程 actor 必須維持在四位維護者名單且仍有寫入權；自然排程與佇列後發布尚須
以本倉真實 run 驗收，不能以本機測試或既有備份排程代替。

正式准入核對同一 run／attempt 已完成的 staging job、GitHub Deployment 最新狀態、
經 artifact digest 驗證的收據、版本／tree／工具／設定與五階段。此時整個 run 仍在
執行正式發布，不能偽稱整個 run 已成功。兩環境收據以 `-staging-next`／`-next`
分開保存。手動入口及舊的完整 run 收據仍受支援。

### 維護者明確派發兩站發布：`deploy-pair`

只有 teddashh、arumwu、Hao0321、detna-vibe-coding 四位操作人可派發或重跑，
dispatcher 與 rerunner 的固定 numeric ID 和目前 repo write 權限都要再次通過；bot 不能授權。
這是人的明確發布責任，沒有等待 cron 的必要，也沒有保證人的回應時間。

1. 確認要發布的完整 40 位小寫十六進位 SHA 已在 main ancestry，且該 SHA 最新的
   main-push Verify **與** CodeQL workflow runs 成功。Merge-group 或同 tree 不能替代。
2. 在 main 的 **Shared release → Run workflow** 選 `mode=deploy-pair`、
   `target=staging-next`、上述 `release_sha`，三個 `recover_*_run_id` 全部留空。
   此 target 是第一站；成功後同 run 會接續 `next`，不需再派發一次。
3. 確認 `AUTO_RELEASE_ENABLED` 精確為 `true`；兩個 Environment 仍各受
   `RELEASE_ENABLED`、已安裝 image/config pins 與既有檢查控制。
4. 查看 admission、deploy、production 的結果及兩份
   `release-result-<run>-<attempt>-staging-next`／`-next` 收據。
   `authorization.kind=operator_dispatch_pair` 綁定 dispatcher ID、source、run、attempt；
   `original`／`triggeredBy` 仍是真正的人。主線前進不會更換這次來源。

准入與 staging 執行前，兩站最新 Deployment 必須存在、狀態為 success，且來源在 main
ancestry 嚴格落後於指定 SHA。失敗、pending、不明、缺少、相同或更晚來源都拒絕；
不採用 workflow_run 的 handoff 例外。`AUTO_RELEASE_ENABLED` 非精確 `true` 會留下
`release_pair_disabled` 失敗；錯誤 target、混入自動事件標記或任何 recovery input 也拒絕。

Production 再查兩站狀態、兩位操作人、CI 與來源，且只接受同 run、同 attempt 的
成功 staging Deployment、已完成 job 與 digest 驗證收據，核對 source/tree、controller、
image、staging config digest、run/attempt 和 authorization。兩站 config 各自綁定自己的
Environment，並非要求 staging 與 production 的設定 bytes 相同。部分成功後換 attempt
重跑不能借用上一 attempt 的 staging；相同 SHA 從別的 run/attempt 也不能接續。

事故仍走既有手動 `deploy`／`handoff` 及明確 recovery inputs，先讀回不明結果；
不要重複派發 paired mode 試圖恢復。終止失敗的 paired receipt 可供既有 handoff／migration
recovery 驗證，但不會改寫原失敗，也不表示允許重新部署。Controller 將 paired intent
轉為既有 operator `mode=deploy`，authorization 只保留在公開 controller 收據與 Deployment；
operator request/receipt protocol、image、五階段與 lease／unknown-outcome 規則不變。

重複通知已發布的版本會略過，較舊版本晚完成 CI 不會把環境倒退。最新 Deployment
若為 `failure`，只有經驗證的 hosted `mode=handoff` 成功收據，精確對應該 Deployment
的 run／attempt、環境及 SHA，才視為已結清並恢復後續版本的自動發布；保留原 failure，
不寫入 Deployment。僅查詢最新一頁（最多 100 筆）成功 dispatch run，以同環境／SHA 的 handoff 標題前綴及不早於 Deployment 的建立時間預篩後，最多驗證 run ID 最新的 5 筆候選，逐一核對操作者、main controller、成功 jobs、artifact owner／digest 及對帳收據；缺證據即停止。
`error`、pending 或其他非成功狀態仍停止。相同 SHA 的 staging 對帳不能代替正式發布所需的
完整通過 staging 收據，仍須手動完成一輪 staging → next；不自動重試未知 migration 或 provider 結果。Actions 與備份
共用 concurrency，採 `queue: max` 保留最多 100 個待執行 run，不取消正在變更的工作。
GitHub 排隊順序可能不同於通知時間，因此來源前後關係仍由准入重新驗證。
佇列語義見 [GitHub concurrency 說明](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency)。

首次啟用須將包含 `sourceMigrationProfile` 的已審 operator image 建置、完成獨立下載
驗證並安裝到兩個 Environment；仍使用既有服務憑證、原始 floor 與 config bytes/hash。
先處理既有未結 journal，不能把本機測試或本段流程說明當成已完成正式發布。
日常應用發布不必重建 operator；operator 本身變更仍經獨立審查、映像驗證與安裝。

### Operator source 與 controller 版本

`Release operator image` 的 `operator_source_sha` 可選已合併 main 的完整 SHA；留空時
使用本次 workflow 的 controller SHA。兩者都必須通過各自最新的 exact-main push
Verify 與 CodeQL；controller 尚在排隊、執行中或失敗時，即使舊 source 已通過也拒絕建置。
所選 source 必須是 controller 本身或其 ancestor；重跑舊 workflow 不得指定更新的 source。
這項限制只適用工具映像建置，應用版本與發布 controller 的既有分離政策不變。

建置使用所選 source 的乾淨 commit/tree 與 tracked archive，controller 不執行 source
中的准入程式。必要 regular files、image-native 測試及獨立 pull 仍須通過；它們不表示
兩個版本的 operator 實作等價，也不保證任意舊 source 含有所需 recovery 能力。安裝前須
另確認所選 source 具備目標環境需要的功能。跨版本 hosted build → native test → OCI
revision/source/digest → 獨立 pull 尚待實際驗收，synthetic 准入測試不替代這項證據。
本次整合發布採相同的已驗 main SHA 作 source/controller，不依賴跨版本建置。

## 2026-10-27 安裝紀錄（歷史）

2026-10-27 05:06 UTC：兩環境已透過共用 Actions 完成真實發布，版本均為
`1db283839296e284602217140a21921072d86629`，五階段全部成功：

- [staging-next 發布收據](https://github.com/FreeTWAI/freedom-platform/actions/runs/40452068872)：04:56 UTC 完成。
- [next 正式發布收據](https://github.com/FreeTWAI/freedom-platform/actions/runs/40452543953)：05:02 UTC 完成，採用上述 staging 收據。
- [工具映像建置與獨立下載驗證](https://github.com/FreeTWAI/freedom-platform/actions/runs/40451864619)：
  `ghcr.io/freetwai/freedom-release-operator@sha256:5b2fa38af5d87ee4117744286931e4ed117e8d86fdb2929b9e676410232b2c39`。

四人帳號均重新核對為 repo admin；兩環境 `RELEASE_ENABLED`、`BACKUP_ENABLED` 都是 `true`，
Environment 沒有人工 reviewer 等待條件。使用各環境的服務憑證與短效 GHCR 授權，不需分發個人金鑰。
正式站 health 回讀 HTTP 200、`status=ok` 與上述版本。這兩次發起人為 `teddashh`；
其他三人的操作紀錄尚未觀察，不能將權限核對寫成四人都已實跑。
新映像的首次自然備份排程尚待觀察，原 timer 的交接由原維運負責人收尾；不阻擋日常部署。
完整接續紀錄：[部署追蹤留言](https://github.com/FreeTWAI/freedom-platform/pull/1105#issuecomment-6432723873)。

## 發布與備份邊界

已核准 main 的待執行 migration 使用原 immutable catalog／SQL policy、交易執行器、lease、ledger prefix、
COMMIT intent 與確認後 floor；不要求新備份。DDL 是資料變更，不能當作可逆程式更新；
破壞性 SQL 仍須在來源審查中明確評估，未知 COMMIT 結果停止且不自動重試／回滾。
跨環境 Actions concurrency 與 DB advisory lease 保留，正在執行的備份或 migration 不會被取消。
舊 journal 仍依原七階段 replay；新 `release-begin-v2` 保留四個 journal stages；有 migration 時確認 COMMIT 即更新 schema floor，
無 migration 時先完成唯讀檢查才建立 journal，健康查核後完成發布。

新增媒體用途時，operator 在原本的隔離候選資料庫分別讀取既有 schema 與候選 schema，
只接受已審 SQL 新增的預設停用政策列（legacy、無 persistence、無 quota／revision）。
既有環境政策與 GC 狀態仍須不變；交易內逐列核對後，將前後政策 digest 綁定 COMMIT intent，
確認提交才更新 floor，供後續發布與日常備份沿用。這不會啟用新用途，也不以 live 狀態自我核准。
Environment config 的 `migrationProfile.last` 是已安裝的最低 frontier。新 operator 在
精確 source/tree 驗證後，從該來源的完整 SQL catalog 推導本次上限，維持 first=1、
唯一缺號 22、SQL policy、既有 ledger 的檔名／雜湊及交易驗證；每次新增已審 migration
不必修改 config secret/hash。`release_migration_frontier_mismatch` 表示候選來源低於
已安裝最低值（或舊 operator 仍要求上限相等），應核對來源及工具版本；不得改 seed
或用 live ledger 自行核准。未知 COMMIT 的對帳要求不變。

若前次備份留下可驗證的未完成 journal，可在 deploy 選填 `recover_backup_run_id`。
可信、已結束的失敗收據須證明尚未進入 capture 且沒有 intent，或 capture 失敗但 dump 尚未開始；
後者接受沒有 intent、唯一 capture-policy intent 的原始 policy digest 仍完全相符，
或原 revision 已提交且通過既有清理讀回；
持有同一 lease 後重新查 Worker、原 floor／ledger／material policy、GC OFF、零 deletion fences
及沒有目前維護角色的 capture backend，才 append abandonment，保留原失敗。
這不是備份成功，也不執行新備份。archive／migration／deploy intent、額外 intent 或任何不確定狀態仍拒絕。
2026-10-27 正式發布已對帳失敗備份 `40315670754`，追加 abandonment 後完成發布；
該備份仍是失敗紀錄。日常發布不需再填這個 run ID。

首次接手時，舊操作者可能已在共用 journal 建立後發布較新的程式。Controller 會核對
該環境最新 GitHub deployment 的成功狀態、四位操作者身分、main／CI 及新舊版本關係；
image 在 lease 內另核對 Worker、未變的 bindings、完整 SQL catalog、DB ledger、原政策
與座標限制，才追加 `legacy-source-adopted`。不重設 seed、不改 schema、不抹除舊紀錄。
若同時有 BEGIN-only 備份失敗，先依原失敗收據與唯讀檢查追加 abandonment，再銜接版本。
有 capture／archive／migration／deploy intent、未核准版本、schema 或設定變動仍會停止。
這類首次接手在 operator 通過 preflight（含版本銜接）後才建立新的 GitHub Deployment，
避免 image 下載或唯讀檢查失敗時，新紀錄遮住原本可信的舊發布。失敗的 Actions 收據仍保留；
缺少 Deployment 不證明沒有副作用，重做前仍須讀回原 journal，未知 intent 不放行。
一般（非 legacy）發布則在 controller 旗標預算檢查後、operator 啟動前建立 Deployment 並寫入
`in_progress`；任一 GitHub 寫入失敗即停止，不進入 provider 或 floor 寫入。

## 歷史安裝紀錄

以下為具日期的歷史觀察，不能代替本頁開頭的最新發布收據。
本機測試、`plan` 或 `check` 成功都不表示已發布。

2026-10-26 安裝進度：兩環境的 account-owned Cloudflare token、原始 floor／config
與私人 image 已安裝；[staging 唯讀查核](https://github.com/FreeTWAI/freedom-platform/actions/runs/40276457566)
及 [production 唯讀查核](https://github.com/FreeTWAI/freedom-platform/actions/runs/40276554245) 通過。
[staging 備份首跑](https://github.com/FreeTWAI/freedom-platform/actions/runs/40276749439) 失敗，
原收據未保存細部階段；遠端 journal 只有 capture-policy intent，尚無 archive intent。
後續唯讀觀察確認維護開關關閉、刪除 fence 為零；本機另驗 343 張表的快照、PG18 dump
及 66 個媒體物件成功，但沒有重現 hosted 失敗，不能拿這些結果替代完整備份驗收。
當時 `BACKUP_ENABLED`／`RELEASE_ENABLED` 皆為 false，並保留舊 timer；
目前開關與交付結果以本頁開頭的最新具日期紀錄為準。

2026-10-25 查核：`teddashh`、`arumwu`、`Hao0321`、`detna-vibe-coding` 都有此 repo
的 admin 權限。現有 main ruleset 仍要求非作者審查、CODEOWNERS、最新推送後核准，
以及 Verify／CodeQL。部署塞車不能直接歸因於「其他人沒有 GitHub 寫入權」。
本變更保留這些規則；部署操作人不需要拿到別人的個人 token。

## 四人的手動處理方式

日常使用上述自動流程。安裝、明確核准的重新發布及失敗對帳時，四人使用自己的 GitHub 登入：

1. 開啟 [Actions → Shared release](https://github.com/FreeTWAI/freedom-platform/actions/workflows/shared-release.yml)，
   按 Run workflow，workflow branch 保持 `main`。
2. 填完整 40 字元的 main commit SHA，選 `staging-next` 與 `deploy`。
   `plan` 是選用的 GitHub 准入預覽；日常部署已內建相同檢查，不必每次先跑。
   日常操作的 `recover_backup_run_id`、`recover_release_run_id`、`recover_migration_run_id` 留空，沿用已安裝的工具映像，不必每次重建。
   暫不提供會漂移的 `main`／tag／短 SHA 作為版本輸入。
3. 在 Summary 看版本、原始發起人、此次執行者、兩個 CI run 及結果收據。
   同一版本最新的 main Verify、CodeQL 必須全部成功。
   新存憑證後，選 `check` 可先驗 Cloudflare 帳戶 token、Worker／路由／Hyperdrive
   讀取、兩個 R2 bucket 列舉及 staging Access health。先安裝正確的 config secret／hash；
   此模式不需開啟發布／備份，也不需安裝 image 或 floor，不建立 Deployment、不修改資料。
   Summary 逐項列出結果；通過只表示這些唯讀請求成功，不證明寫入權限、DB、備份或可部署。
   帳戶驗證被拒時，會另以唯讀請求辨識是否誤存有效的使用者 token；若是，顯示
   `release_account_owned_token_required`，不把它當作帳戶服務憑證通過。帳戶 token
   從 Cloudflare **Manage account → Account API tokens** 建立，與個人頭像下的
   My Profile → API Tokens 不同（[Cloudflare 說明](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/)）。
   Access 回傳重新導向時顯示 `release_environment_redirect_rejected` 與 HTTP 狀態，
   不跟隨 Location、不轉送憑證；檢查應用已儲存的 Service Auth 政策及指定的 service token。
4. staging 成功後，選同一版本、`next` 與 `deploy`。正式 `next` 會要求同一版本、
   同一發布工具 digest 最新的 staging 發布成功，而且成功收據須來自可信的完整 workflow 執行。
5. 查看每個階段和 GitHub Deployment。失敗先看收據；migration 或 provider 結果
  不明時，由操作人讀回實際狀態再處理，不能直接反覆點 Re-run。

完成對帳並確認可再次執行後，staging 應使用一次新的完整 dispatch；若依既有處理決定
重跑既有 run，須選 **Re-run all jobs**。正式准入要求 admission 與 deploy 來自同一個
attempt；只重跑 deploy／failed jobs，可能因 admission 屬於舊 attempt 而被拒絕。
這不授予未知結果的 migration／部署重做權；先確認前次 provider 與 DB 的實際結果。

### 部署已確認，health 失去租約或最後 handoff 失敗

一般五階段發布若已確認 deploy，卻在唯讀 health 階段失去租約，也可在同 run 重新取得
新租約。必須讀回與開始 health 前完全相同的 journal head、原 run 的 stage 2、已確認的
Worker version ID／source／bindings，並核對完整 ledger／政策、GC OFF／零 fences 及零其他
發布／備份 session。重新執行指定版本的 health、protocol、assets、anonymous smoke，
再核對 DB、政策與 Worker 未變，才寫 health，將新 lease／floor 交回原流程完成 handoff。
最多三次 busy 重取、間隔兩秒；成功的 health 保留 `leaseLoss`／`leaseRecovered`。
若 health 紀錄可能已寫入、head 已變、smoke 失敗、外部中斷或較早階段失敗，停止同 run 復原，
保留原失敗供 hosted 讀回；不重送未知 PUT，也不重做 SQL、publish、備份或旗標操作。

一般五階段發布若只有 handoff 的租約連線失去，會在同一 run 內先銷毀舊連線，
最多嘗試三次取得新 session 的同一把鎖（busy 間隔兩秒）。重新建立控制紀錄、floor 與 Worker reader，
核對原 journal head 未變、pending 正是本 run 的 handoff、完整 ledger／素材政策、GC OFF／零 fences、
沒有其他發布或備份 session、Worker／bindings 及指定版本公開 health，才追加唯一缺少的 handoff。
成功仍是正常五階段 `passed`，handoff 另保留 `leaseLoss` 與 `leaseRecovered: { cause, attempts }`，
可沿既有 staging 收據准入正式發布。任一差異、鎖持續 busy 或 migration／deploy 失去租約都不自動收尾；
不重做 migration、部署、備份或旗標變更，保留 `release_lease_lost` 並沿下列 hosted 入口對帳。
若 handoff 是否寫入仍未知，仍留給 hosted 入口確認，不在同 run 重送。

若本 run 的 `floor.passed('handoff')` 已成功返回並記住 final head，只有最後
`lease.release()` 以 `release_lease_cleanup_failed` 失敗，另走獨立的同 run 唯讀復原。
先銷毀失聯連線並更新連線池，最多三次取得新 lease（僅 busy 間隔兩秒）；讀回完全相同的
原 request／final head、pending null、完整 DB／ledger／政策、GC OFF／零 fences／零其他
發布或備份 session，以及已確認 Worker version／source／bindings。指定版本公開 health
通過後再次核對完整狀態，正常釋放新 lease 才回傳正常 handoff `passed` 與上述租約診斷。
此分支不追加 journal、不重做 SQL、部署或備份；未知 append、head 或 run 改變、鎖仍 busy、
任何讀回／health／清理不符，都保留原 cleanup failure 供 hosted 對帳。heartbeat timeout 不變。
此新增分支目前僅經本機 fixtures 驗證，尚未由 hosted 實際發布驗收；也未定位歷史 heartbeat timeout 根因。

租約每 20 秒以單一查詢核對 DB／pid／登入角色及實際持有的 advisory lock，heartbeat 的
client timeout 為 30 秒，容忍多秒同步工作；連線 error／end、身分改變或缺少鎖仍立即中止。
公開 `leaseLoss` 只保留第一次原因、持有與距上次成功 heartbeat 的毫秒數、成功 heartbeat 數量，
以及可選的白名單 SQLSTATE／Node error code；不包含錯誤訊息、主機、SQL 或憑證。
診斷原因為 `heartbeat_timeout`、`heartbeat_failed`、`identity_changed`、`lock_not_held`、
`connection_error`、`connection_ended`；目前不能由歷史 `release_lease_lost` 推定根因。

四人可在同一個 Shared release 入口選 `handoff`，填原失敗 run 的完整 source SHA、
相同環境，並在 `recover_release_run_id` 填原 run ID；`recover_backup_run_id` 留空。
此入口須先合併並安裝包含它的 operator 映像；沒有安裝的舊映像不能執行新模式。

控制程式核對原 run 的身分、attempt、失敗 job 與有 digest 的公開收據，要求
preflight、migration、deploy、health 全部已通過，只有最後 handoff 失敗；另接受恰好
preflight、migration、deploy 通過，health 以 `release_lease_lost` 及合法公開 `leaseLoss` 失敗。
取得同一把資料庫鎖後，讀回既有 journal、完整 ledger、素材政策、GC／殘留工作、
Worker 版本及設定，並重新檢查指定版本的 health。全部相符才補上唯一缺少的 handoff。
若 handoff 其實已寫入、只是回覆或鎖清理失敗，則只讀回確認，不重複寫紀錄。

health 失鎖證據使用獨立 `freedom.verified-failed-release-health/v1` 格式與
`failureBoundary: health_lease_lost`，舊映像會拒絕此格式。只有原 run／attempt、
source／tree、環境、controller、原映像與 config 全相符，且 journal 證明 deploy 已確認，
才可接受 stage 2（缺 health）或 stage 3（health 已寫入、回覆可能遺失）。重新取得 lease 後
核對原 confirmed Worker version ID、DB／政策／GC／sessions、完整公開 smoke，並再次讀回
DB 與 Worker，才依序追加缺少的 health、handoff；已存在的 health proof 不覆蓋。
若最後已是原 run 的 handoff，僅重新驗證。未知 publish／migration、後續 journal 工作或
讀回不符一律停止；已寫入但結果不明的 append 仍須下次 hosted 讀回決定，不能直接重送。

這個模式不執行 migration、重新部署、備份或旗標變更，也不建立新的 GitHub Deployment。
原 run／Deployment 保留 failure；新的 Actions 收據以 `reconciled` 連結原失敗及此次操作者。
若不符合上述兩種失敗邊界、原收據已過期、config 已變動或 journal 已有後續工作，會拒絕復原；
不能用此入口跳過未知寫入的對帳，也不能將一次收尾成功當成新版本發布成功。

使用自己的 GitHub 登入即可。原始發起人及重跑者都會再查當下權限，帳號同名但 ID
不同、權限已撤銷或不在四人名單內，都不通過。Actions 使用短效 `GITHUB_TOKEN`
查驗和登記發布；不需要 repo 管理員的 PAT。

### migration 已確認 COMMIT，但部署前失去租約

若 journal 已記下 migration 的 `committed`，之後才在提交後驗證或部署前失去租約，
DB 已是新 schema，Worker 仍是前一版（與一般發布在 migration 和 deploy 之間的狀態相同）。
floor 停在這筆未結清的發布，後續發布與備份都會被擋住，不能直接重跑原 run。

四人可在 Shared release 選 `deploy`，填原失敗 run 的同一個完整 source SHA 與相同環境，
並在 `recover_migration_run_id` 填原 run ID；`recover_backup_run_id`、`recover_release_run_id` 留空。
此入口須先合併並安裝包含它的 operator 映像。正式站仍要求同一版本、同一映像最新的 staging
發布成功，所以安裝新映像後，先以新映像在 staging 發布一次同一版本。

控制程式核對原 run 的身分、attempt、失敗 job 與有 digest 的公開收據，要求只有 preflight
通過、migration 以 `release_lease_lost`（含公開 `leaseLoss`）失敗。operator 取得同一把
資料庫鎖後，以唯讀交易確認原 commit intent 的交易為 committed、ledger 等於候選版本，
再讀回 floor、素材政策、GC OFF／零 fences、沒有其他發布或備份 session，且 Worker 版本與
bindings 前後未變，才追加 `release-abandoned`：結清原 run，保留已提升的 schema／source floor。
同一 run 接著照一般流程：migration 以唯讀方式重做提交後驗證（ledger、grants／RLS、runtime
探測），不送任何 SQL；deploy、health、handoff 記在本 run 自己的 journal 項目。

原 run／Deployment 保留 failure，本 run 另建自己的 Deployment，收據以 `migrationReconciliation`
連結原失敗。COMMIT 結果不明（只有 intent、沒有 `committed`）、交易已 abort、已有 deploy intent、
其他失敗原因、原收據過期、config 或 Worker 已變動，都會拒絕。摘要中的 recovery request
只表示原失敗收據已通過准入；只有經驗證的 operator 結果才會另列 COMMIT 讀回及結清成功。

若本 run 結清後又失敗，先持鎖唯讀核對最新 journal，依實際狀態處理：

- `release-abandoned` 已確認，且尚未產生新的 `release-begin-v2`（`pending=null`）時，
  才可發起同一版本的一般 deploy，不必再填原 run ID。
- 新 begin 已確認但 migration `passed` 尚未寫入（stage 0、空 intents），或 migration 已
  passed 但尚無 publish intent（stage 1、空 intents）時，新的 run 仍未結清。一般 deploy、
  原 run ID 或新 run ID 的 migration recovery，以及 handoff 都不能用來跳過它。
  停止重送，保存新 run 收據，由 release owner 持鎖讀回，另行準備並審查符合該狀態的結清程序；
  本入口不提供這兩種 pending 的恢復，不可刪除 journal、降低 floor 或重跑已提交 SQL。
- 已有 publish intent 或其他未知效果時，同樣停止並依該階段讀回對帳；不能推定尚未部署。

其他版本、版本銜接與備份要等這個版本部署完成。

## GitHub Environment 安裝

入口為 Settings → Environments → `staging-next`／`next`。兩個環境分開設定，
Deployment branches and tags 選 Selected branches and tags，只加 **branch `main`**。
不新增只能由 Ted 核准的 Environment reviewer，避免重建同一個人工瓶頸。

| 種類 | 名稱 | 用途 |
| --- | --- | --- |
| Variable | `RELEASE_ENABLED` | 安裝與 staging 真實演練完成前維持 `false` |
| Variable | `BACKUP_ENABLED` | 獨立安裝備份入口；未設或非 `true` 時拒絕，不能由發布開關推定 |
| Variable | `RELEASE_OPERATOR_IMAGE` | 已審查且本倉 Actions 可讀的 OCI image，固定 `ghcr.io/freetwai/freedom-release-operator@sha256:…`，不能用 tag |
| Variable | `RELEASE_CONFIG_SHA256` | 下方 config 的完整 UTF-8 bytes SHA-256，包含檔尾換行 |
| Secret | `RELEASE_CONFIG_JSON` | 此環境的資源、DB 身份、外部 floor seed 與 migration profile；不接受程式或旗標決策，格式見 [operator protocol](operator-protocol.md) |
| Secret | `CLOUDFLARE_API_TOKEN` | 團隊服務帳號的環境專用 token；僅核准的 Worker 部署、目標 R2 備份／讀回及必要資源權限 |
| Secret | `MIGRATION_DATABASE_URL` | 此環境的專用 migration role，保留現有角色、目標與 TLS 核對 |
| Secret | `RUNTIME_DATABASE_URL` | 此環境既有 app role，migration 後用獨立唯讀交易確認實際登入與讀取權限 |
| Secret | `BACKUP_DATABASE_URL` | 此環境的 SELECT-only snapshot／備份 role；policy／capture pin 寫入使用既有 migrator 連線，不擴充 backup role 權限 |
| Secret（僅 staging） | `CF_ACCESS_CLIENT_ID`／`CF_ACCESS_CLIENT_SECRET` | 既有 staging Access 應用准許的團隊 service token，僅傳送到固定 staging health origin |

不要把個人 token 或含憑證的 JSON 放進 workflow inputs、repo 或公開 artifacts。
由秘密管理器把值寫入 Environment secrets；操作人只需能啟動 workflow。
權限能否細分到單一 Worker／bucket，須依 Cloudflare 實際 token 類型核對，不能僅靠
變數命名宣稱已隔離。以實際部署、備份工具使用的 API 決定最小權限。
Staging 保留整站 Access；不得為了 health 檢查關閉保護。Access service token 與
Cloudflare 管理 API token 是分開的憑證。正式公開 health 不接受這組 Access 憑證。

2026-10-25 本輪已把兩個環境設成只接受 main，並寫入 `RELEASE_ENABLED=false`。
兩環境的 migrator、app、backup 服務帳號各自完成實際唯讀連線、DB／role 與
PG18／TLS 核對後，已分別寫入上述三個 Database URL secrets（共六組）。
沒有變更角色、重設密碼或執行 live migration。現有 Cloudflare token 經 API
確認屬於個人帳號；它沒有被複製到共用 secrets。當時團隊 Cloudflare token、Access
service token、image 與 config 尚未安裝，發布未啟用。

## Enable LINE or Google login

先在兩站安裝支援 `--login-bindings-v1` 的已審查 operator image。確認 repository 與
organization 都沒有使用 [範本](.env.example) 中的六個 secret 名稱，並保留給
GitHub Environments 專用，避免缺值時繼承其他層級的設定。每站各用一份放在 repo 外的
0600 私有檔，只填要設定的項目，刪除其餘行後執行一次。

```sh
gh secret set -f <private 0600 file> --env <staging-next|next> -R FreeTWAI/freedom-platform
```

- LINE 需要 Login channel ID 與 LIFF ID。Webhook 驗簽另需 Messaging channel secret，回覆另需 access token。
- Google 需要 OAuth client ID 與 secret，並須核准 `FREEDOM_PASSWORD_RESET_EMAIL_ENABLED="true"`。`EMAIL` 也須允許從 `no-reply@mail.freetwai.com` 寄信。

以 PR 審查 [flag-decisions.json](flag-decisions.json)，在目標環境明確設定
`FREEDOM_LINE_ENABLED` 或 `FREEDOM_GOOGLE_LOGIN_ENABLED` 為 `"true"`。
照常發布合併後通過 CI 的 main SHA，先 `staging-next`，成功後才 `next`。
每次 deploy 都在同一版上傳非空值為 `secret_text`，輪替時重新供值再發布。
移除 GitHub secret 或留空會保留 Worker binding。關閉登入須明確決議 `"false"`。

## 首次安裝與備份接手

1. 原始碼通過必要審查、合併及相同 main 版本 CI 後，由四人之一執行
   `Release operator image`。它只封裝已追蹤來源，實跑 image 內 PG18、R2、migration
   與 smoke 邊界驗證，再以短效 job token 發布 GHCR；不讀取部署秘密。
2. 保持 GHCR 套件 Private，把輸出的不可變 digest 安裝到兩個 Environment。
   發布 workflow 會將套件連結本倉；確認 Package settings 的 **Manage Actions access**
   已給 `freedom-platform` Read 或更高權限（Codespaces access 是另一項設定）。
   部署與備份 job 使用 `packages: read` 的短效 `GITHUB_TOKEN` 登入並下載固定 digest；
   權杖只經 stdin 傳給 runner 上的 Docker，暫存登入資料在啟動 operator 前刪除。
   不需要改組織的公開政策、建立個人 PAT 或另存 registry secret。
   `Release operator image` 的 `verify-pull` 會在另一個乾淨 runner，使用只有
   `packages: read` 的 job token 實測下載；不能以 image build／push 綠燈替代。
   從原操作者保留的 legacy floor、素材政策及座標約束建立獨立核對的私人 seed；
   不得以當下 DB 狀態自行核准新的還原下限。固定 config bytes 與 SHA-256 必須一致。
   若網站只有程式更新、最後 migration 仍是舊版本，可用 seed v2 明確採納已部署的
   後繼版本；先獨立核對該版 main／CI、provider、DB ledger 與原政策。Operator 再
   驗 Git ancestry、兩個 tree 和完整 SQL catalog；原 legacy floor 不改寫，不能用
   v2 接受新增／變更／刪除 migration 或跳過原座標約束。
3. 補齊服務憑證、原始 floor 與 image 後，開啟 staging 的 `RELEASE_ENABLED`，
   執行一次真實五階段發布並核對收據。成功後啟用 `next`，以同一版本完成正式發布。
   不先啟動新備份、不要求最新自然備份，也不更動原資料庫還原下限。
4. `BACKUP_ENABLED` 獨立控制每日備份。先確認真實 dump、遠端讀回、隔離還原及清理，
   再觀察每日 **05:43 UTC** 自然觸發的兩環境收據；人工重跑不能冒充自然首試。
   舊 timer 由原維運負責人處理，在備份接手確認後退役；此事不阻擋正常程式發布。
   新舊入口仍共用 DB lease，正在執行的備份不會因發布而被取消。
5. 四位操作人各自使用自己的帳號，Actions 保留原發起人、重跑者、版本與結果。
   其他帳號有權限不等於已觀察到他們的操作；實際操作與第二操作者演練另記錄。

目前沒有未結案 floor 的自動重做功能。缺漏或未知副作用先讀回對帳，不靠重跑取得成功。
舊七階段契約的自然備份證據檢查只保留作歷史相容；不適用於一般 `independent` 發布。

### Operator image 的 PostgreSQL 不得比資料庫舊

Operator image 內建的 PostgreSQL 工具必須與資料庫伺服器同版或更新，目前為 18.7。
18.7 伺服器會替新建欄位加上 `pg_attver` 欄位選項；18.6 的 `pg_dump` 會把它寫進封存，
18.6 在隔離還原時再以 `unrecognized parameter "pg_attver"` 拒絕。收據只顯示 `backup`
階段失敗、`backupFailure.stage=restore` 與 `snapshotDump=completed`，floor 留下未結案的
capture-policy 與 archive 兩筆 intent。這個邊界沒有 hosted recovery：須由操作者以較新的
PostgreSQL 實際還原同一封存通過後對帳。2026-12-23 staging 備份 run 51284615690 即停在這裡。

資料庫供應商升級小版本後，先更新 `image/Dockerfile` 的 PostgreSQL base digest，重建、
獨立下載驗證並安裝 image，再套用會新增欄位的 migration。`image-native.mjs` 會在發布
image 前拒絕 18.7 以下的工具，並確認內建伺服器接受帶有該選項的陳述式。

### 已上傳封存，但完成紀錄的寫入結果不明

備份在 `backup` 階段以 `release_control_write_unknown` 結束，且保留原 capture-policy
與 archive 兩筆 intent 時，可由四位操作者在 **Shared release** 選 `mode=deploy`、
相同環境與已驗證 main SHA，將原備份 run ID 填入 `recover_backup_run_id`。
這條路徑須先完成新 operator 的獨立審查、main CI、映像建置／獨立下載驗證及安裝；
不是重跑舊備份，也不支援自動排程或 Shared backup 的新備份模式。

Controller 核對原 run／attempt、失敗 job、artifact digest、來源及設定；operator
持有共用 lease，先核對原 floor、DB ledger／政策／座標、Worker、GC OFF、零 deletion
fences 及沒有原維護角色的 capture backend。只 GET 原 intent 指定的封存檔，逐 byte
驗證大小與 SHA-256，再用既有封存驗證器核對 manifest、dump、snapshot evidence
及每個物件，於無外部網路的 PG18／本機 R2 執行隔離還原及清理。
還原後再核對 live 狀態與 journal head，全部相符才追加 `backup-reconciled`，並接續
本次原有五階段發布。公開收據以 `backupRecovery.status=archive_restored_after_readback`
區分這次補驗證；原失敗 workflow、run ID 與兩筆 intent 保留。

封存不存在、內容不同、還原／清理失敗、租約中斷或來源狀態改變都停止。
不重新 pg_dump、不重送 archive PUT、不刪除／覆寫封存或 journal、不改 GC／pins、
不從 live 狀態重建 seed，也不把還原結果接回正式應用。新 journal event 需要新版
reader，寫入後不可把 operator 降回不認識它的版本。

### 備份失去租約、沒有 dump 邊界收據時

2026-11-09 的 staging 備份 [42633444532](https://github.com/FreeTWAI/freedom-platform/actions/runs/42633444532)
在讀取控制鏈時以 `release_lease_lost` 結束；後續發布
[42722381689](https://github.com/FreeTWAI/freedom-platform/actions/runs/42722381689)
在 preflight 以 `release_floor_unsettled` 停止。這兩份失敗收據不能證明目前 pending
有哪些 intent，也不證明封存存在。本段支援需經獨立審查、main CI、映像建置／獨立下載
與兩環境安裝後才可使用；程式測試不代表上述 live 紀錄已結清。

手動 Shared release 使用原備份 `recover_backup_run_id`，仍選已驗證的完整 main SHA。
Controller 僅接受已驗證的 terminal failure、preflight passed／backup failed、
`release_lease_lost` 與有界 leaseLoss；保留 `backup_lease_lost`，不推定 before_dump。
Operator 重新持有租約後依完整紀錄鏈選擇：

- 沒有 intent：讀回 DB／Worker／政策、GC OFF、零 fence、沒有任何該維護角色的 capture session，追加 abandonment。
- 只有 capture-policy intent：另核對相同 capture revision，或未提交政策的完整 before digest；保留來源 pins，追加 abandonment。
- 同時有 capture-policy 與 archive intent：沿上方封存 GET、驗證、隔離還原、清理及第二次 live 核對，才追加 reconciliation。

新增邊界不接受 legacy predecessor、其他 intent、缺少或不同封存、未知政策、
活躍 capture session 或再次失鎖。不擷取新備份、不重送 PUT、不重設 floor，原 failure 保留。
後續 release 與 daily backup 都必須使用可讀 `backup_lease_lost` 的已安裝版本；寫入後
不可降回舊 reader。正式環境仍需自己的相符證據與同來源成功 staging 收據。

### 備份在上傳前失敗時的手動接續

四位操作人可在 `Shared backup` 選同一環境，於 `recover_run_id` 填入原失敗 run ID，
啟動一次新的完整 workflow。這不是 Re-run，也不把原失敗改成成功。
控制程式先向 GitHub 核對原 run 已完成且失敗、main workflow、操作者、該環境 job
及原 artifact；同 source／tree／config 才能接續，image 可更新到已審的修正版。
Operator 取得原共用 DB lease 後，再讀回未變更的 Worker、ledger、政策與原 floor，
確認原 capture backend 已結束、維護開關關閉且沒有刪除 fence，才追加
`backup-abandoned` 歷史紀錄並開始新的備份。所有來源 pins 與原失敗證據保留。

既有 capture revision 路徑仍要求唯一 capture-policy intent；新增 `before_dump` 邊界只接受
沒有 intent，或 policy（僅排除 generation）與 intent 的 `before` digest 完全相符且尚未提交。
兩者也可由獨立 deploy 接續；legacy predecessor 仍只限原 BEGIN-only 路徑。任何 archive intent 都拒絕。
上傳結果不明、migration／deploy 失敗、舊程序仍存活、設定或狀態已改變都拒絕；
不覆寫 seed、不刪 journal、不自動重送 PUT，也不能以此取得自然排程成功證據。
每個失敗 operator 階段都記錄固定 `failureCode`；公開收據只發布最後失敗階段的合法
`release_` 識別碼，Summary 同步顯示，無合法識別碼時為 `release_operation_failed`。
備份另保留階段、snapshot dump 進度、清理結果與固定 SQLSTATE／網路診斷碼；
不包含原始錯誤、cause 或憑證。

## 執行與失敗處理

發布紀錄的 GET 遇到網路／逾時、HTTP 429 或 500／502／503／504 時最多讀取三次，
每次仍受原 30 秒期限與 DB lease 限制；遵守五分鐘內的 Retry-After 秒數，
更長的等待直接停止，不提前重試；lease 中斷即停止等待。
完整鏈、digest、大小與權威檢查保留，認證拒絕、缺漏與內容不符不重試。
公開失敗碼區分讀取網路、逾時、限流與暫時不可用，不輸出原始錯誤或私有內容。
這個讀取處理不重送 PUT，也不自動重做 migration 或部署；未知寫入結果仍先讀回對帳。

workflow/controller 固定在 `job.workflow_sha`；應用程式使用所選版本的獨立 checkout。
兩者都須位於 main 歷史。選版工作沒有環境 secrets。執行工作重新查 GitHub 權限與 CI，
再使用該環境的設定。GitHub Deployment 明確登記所選應用版本，避免誤記為 controller 版本。

Deployment payload 和 success status 可由有寫入權的流程建立，單靠這兩者不能證明 staging
做過完整發布。正式環境會另向 GitHub 查 Shared release 的 workflow ID／path、main
controller、成功 run／attempt、四人帳號 ID 及該次 admission／deploy jobs；再下載該 run
專屬的 `release-result-<run>-<attempt>` artifact，核對 GitHub 提供的 digest，讀取唯一且有
大小上限的 `receipt.json`。收據必須綁定同一 Deployment ID、source／tree、operator、
staging config、操作者及該發布契約的全部階段成功（一般發布為五階段）。最後重讀 run 與最新 Deployment，拒絕已重跑或
被新紀錄取代的結果。Artifact 缺失、到期、舊 attempt、plan-only 或不完整收據都不放行。
這依賴受保護 main 的已審查 workflow 與 GitHub artifact 歸屬，不能替代 operator／provider 實跑。

發布工具在一次性的 GitHub hosted runner 容器內執行，不 SSH 回個人電腦，不掛 Docker
socket 或家目錄。整次發布只有一個 operator process，以維持資料庫 lease／heartbeat
和一致的清理責任。兩個環境先共用一個不取消正在執行工作的 concurrency group；
資料庫 lease 還必須協調現有排程和舊操作入口。GitHub concurrency 本身不涵蓋外部操作者。
排隊中較舊的 run 仍可能被 GitHub 的 concurrency 規則取代，需看 run 的實際狀態。

一般發布固定為 preflight → migration → deploy → health → handoff；舊七階段紀錄僅供相容讀回。
每日備份獨立完成遠端讀回、隔離資料庫與物件還原及清理，不參與一般發布准入。
任一不完整結果都不能標成成功。控制程式失敗後不重啟發布、不自動 rollback。
釘選的 Wrangler 4.138 自己會對部分網路／5xx／429 錯誤重試上傳，最多三次；
「只啟動一次 Wrangler」不等於「只有一次 provider upload」。不明結果仍須讀回對帳。
中斷時 receipt／Deployment 可能停在 running／in_progress，代表要讀回核對，不能視為已回滾。
容器若未確認停止，控制程式會回報清理未確認，保留私人工作磁碟到一次性 runner 銷毀，
不會刪除可能仍在執行的 PostgreSQL 資料目錄。它不會把這種結果算成成功。

現行操作者在 [2026-10-25 的交接留言](https://github.com/FreeTWAI/freedom-platform/pull/1038#issuecomment-6394000777)
補充了實際踩過的限制：Worker deployments 清單和 edge smoke 可能暫時仍讀到舊版，
只能有界重讀並保留各次結果，不可因此再次部署。原生 dump 目前的 180 秒上限仍是
待實測預算；必須在 hosted runner 到實際資料庫區域測量後才可安裝，不能拿本機
合成資料的耗時背書。程式對訊號／timeout 一律回報失敗，即使程序回傳 exit 0。
排程接手還須判斷暫停期間是否錯過時段；既有 systemd `Persistent=yes` 可能在啟動時
立即補跑，不能把所有啟動後的執行都當作交接失敗。這些仍是後續 operator 安裝驗收項。

旗標值以 owner 的既有決策紀錄為準；Environment config 只是傳遞設定，不是新旗標
的核准來源。變更須以經 code owner 審查的 PR 編輯 [flag-decisions.json](flag-decisions.json)，
記錄各 target 的布林字串值、決策人、日期及本倉 GitHub 決策網址；再正常發布合併後的
精確 main SHA，先 `staging-next`、成功後才 `next`。本次記錄 Ted 於 2026-10-27
決定兩環境的 `FREEDOM_COMMUNITY_RELATIONS_ENABLED="true"`；既有搜尋旗標維持原值。
移除 entry **不會關閉**旗標；關閉須明確設定 `"false"`。缺少整個檔案時保留所有既有旗標。

決策僅從准入 SHA 的 Git blob 讀取，不讀 workflow input、Environment config 或網路。
只允許 `FREEDOM_*_ENABLED` 的 plain-text 布林旗標，名稱總長最多 64 字元、決策網址最多
160 字元，每 target 最多保存 64 筆決策；與 live 不同的變更每次發布最多 16 筆，
另查核序列化 metadata 預算，超限在 begin／publish 前以 `release_flag_changes_too_many` 拒絕。
需要變更多個旗標時，請拆成多次發布。`plan` 未讀 live，保守地將本 target 決策視為變更。
未知欄位、其他變數或 binding 類型一律拒絕。`plan` 列出決策（`from: null` 表示未讀線上舊值，
不代表已新增）；`check` 用唯讀觀察列出實際差異（此時 `null` 表示線上不存在）。
發布收據只公開 `name/from/to/record`；確認部署後 floor 採用預期 bindings hash，
後續備份與發布沿用新 hash。未知部署結果仍停止對帳，不自動重試。

該次操作者回報的 rollback floor 是 `36bec661`／schema 189，並正在準備
下一版；這是具日期的交接觀察。接手時必須重讀權威 floor，僅能前進，不能直接把
這個歷史值寫死在 Actions。

只上傳固定欄位的公開 JSON 收據，不上傳 operator stdout/stderr、DB dump、物件、
原始設定或 provider response。operator 每階段可寫進度，controller 只輸出白名單內的
階段名稱、狀態及上述公開旗標差異。這不是對惡意發布工具的防洩漏沙箱；image 本身仍須審查與釘選。

## 還差什麼才算完成

`portable/` 現在已有可執行、可測試的元件：

- `postgres.mjs`：原生 PG18 快照 dump，以及磁碟上的全新隔離還原，僅開私人 Unix socket。
  完整讀完及驗證備份串流後才執行單一交易還原；正式資料庫 URL 不能作為還原目的地。
  遠端連線要求完整 TLS 驗證，SQL role 與 PlanetScale 分支登入名稱分開核對。
- `lease.mjs`：沿用舊每日備份的 advisory lock，正常發布持續使用同一連線；
  連線中斷撤銷工作訊號並保留原因。只有上述 handoff 查核全通過，才以新租約完成同 run 收尾。
- `backup.mjs`：沿用既有 daily backup coordinator，實際執行同一快照的 DB dump 與
  媒體擷取、封裝、遠端完整讀回、PG18 與本機原生 R2 還原、隔離證據比對及清理。
  前後核對 Worker source／bindings、完整 migration ledger 和 material policy digest；
  runtime role 不得有倒退 sequence 的 UPDATE 權限。備份完成後仍保留來源 pins 與
  整次發布的 lease，供接續 migration 使用。
- `capture-policy.mjs`：先寫私人操作意圖，再條件式開啟擷取保護。若 UPDATE 結果不明，
  先確認該次 PID／database／role／隨機 application name 的 backend 已停止，才關閉
  自己 revision 的保護；不能讓較晚提交的 UPDATE 在清理後重新開啟維運。
  實際啟用 UPDATE 前立即重查 lease／abort；準備或寫意圖期間失鎖時，不送出新的啟用寫入。
- `migration.mjs`／`canonical-sql.mjs`：使用已釘選來源的 migration runner，將 runtime
  grants 放在同一交易。核對 ledger、RLS、權限和 GC，再以實際 app／backup 角色唯讀探測。
  COMMIT 回覆不明時保留交易 ID，只提供讀回判斷，不允許直接重跑。
- `build.mjs`：複製指定 commit 與 lockfile，以固定工具建置前端及 Worker dry-run，
  核對來源未變與輸出 digest；建置程序不繼承部署憑證。已實跑 `0ec26d5c` 的本機
  npm 安裝、build、Wrangler dry-run，這不是 image／hosted runner 的驗收。
- `deploy.mjs`：讀回 active version、bindings、route、crons、workers.dev、Tokyo placement
  與 Hyperdrive cache；套用本 SHA 的 owner 決策並安裝所提供的登入設定，保留其他旗標、秘密與綁定，只呼叫一次 Wrangler。Provider 清單延遲或
  GET 失敗會留下觀察紀錄並有界重讀，不再次發布。兩環境已完成實際唯讀核對；
  provider mutation 的實際驗收結果另見本頁開頭的發布收據；本機合成驗證不等於發布。
  另讀取 service metadata 核對 Workers Logs，明確保留目前的停用狀態；若已啟用
  Logs／traces 或出現未支援設定，在上傳前拒絕，不靠 `--keep-vars` 猜測會保留。
- `control-store.mjs`／`floor.mjs`：在私人 R2 保存有序操作紀錄，以獨立釘選的 seed
  和原始 legacy floor 為起點。每次核對完整前後關聯，缺檔、分叉、舊 head 或未結案
  操作都拒絕繼續；不能由目前資料庫重新造一份權威。COMMIT 前先保留交易 ID，確認
  提交後立即提高還原下限，後續權限探測仍需完成才算 migration 通過。這些 R2 操作
  以合成 transport 驗證並接入完整 image entry；live seed 已於 2026-10-26 安裝，
  目前操作結果以具日期的 Actions 收據為準。
- `coordinate-fence.mjs`：唯讀核對原有十個 repository coordinate 約束，還原時只接受
  已釘選的 PG18 定義差異。保留原始核准資料，不重建或放寬約束；已對正式 DB 做
  唯讀比對，十項吻合。備份與 migration 現在要求接入外部意圖保存及約束驗證。
- `backup-storage.mjs`／`backup-tar.py`：使用既有 create-only 檔案存放器保存媒體，
  大小受限的 TAR 只接受固定範圍的普通檔案。下載副本先核對整體 digest，再檢查
  全部 member；拒絕重複路徑、穿越路徑、symlink 與特殊檔案，不使用 `extractall`。
- `cloudflare.mjs`／`intent.mjs`：來源媒體唯讀；遠端備份使用唯一 key、寫入前先同步
  私人磁碟上的操作意圖、只上傳一次，再完整下載比對。REST 寫入仍標示
  `atomicCreateOnly=false`，不能宣稱 provider 保證原子防覆寫。意圖紀錄只保護相同私人
  工作目錄中的重試；跨 runner 的對帳與證據保存仍屬完整 operator 的工作。
  Worker binding digest 可供前後比較；健康檢查只接受指定 SHA，不帶管理 API token，
  staging 則使用只送到固定 origin 的 Access service headers，拒絕跟隨重新導向。

這個備份 adapter 仍要求上層提供已核准的來源、ledger 與 material policy digest。
比對 digest 不等於驗證外部 retained floor 的權威；live seed 使用另行核對的原始 authority。
image 安裝與發布、自然排程、第二操作者演練各自保留實際驗收紀錄。原生 PostgreSQL／R2
演練使用合成資料；Cloudflare HTTP 邊界使用磁碟上的合成遠端副本，沒有接觸遠端
bucket、Worker 或正式資料庫。

舊發布程式綁定私人主機的絕對路徑、歷次 operator kit、保留 floor 和 systemd 排程。
共用入口改用固定 image，沿用現有
[migration runner](../cloudflare/migration-operator.mjs)、
[daily backup coordinator](../../packages/media-migration/backup-daily.ts) 及
[備份 CLI](../../scripts/media-backup-daily.ts)，完成 [operator protocol](operator-protocol.md)
列出的操作順序。`entry.mjs` 串接實際元件，`candidate-contract.mjs` 從指定來源在全新
隔離 DB 推導預期權限；`smoke.mjs` 重用既有唯讀 health／protocol／assets／anonymous 驗證。
本機 image 已以 UID 1001、唯讀根目錄、無網路執行 native fixture；這不是遠端發布。
備份 adapter 由 image 內的固定 `tsx` 載入既有 TypeScript
模組；TAR codec 使用 Python 標準函式庫。純粹產生符合格式的收據不能替代這些操作。

一般發布啟用標準是：已審查 image 在 hosted runner 完成真實 staging 五階段發布，
正式環境核對同版本、同工具的可信 staging 收據。每日備份與第二操作者演練
各自驗收，不重新成為普通發布的等待條件。不得因此宣稱 UF:INT-18、AP:OPS-07、
UF:INT-23 或第二操作者還原要求已完成。

本機入口：`node --test deploy/cloudflare/test/shared-release.test.mjs`，涵蓋 GitHub 准入、
收據、私有程序、Cloudflare 傳輸失敗及清理拒絕條件。
私人意圖檔案例優先使用 repo 的 `.freedom` 磁碟，再檢查 `/var/tmp`。若工具環境把兩處
都映射成 tmpfs，可設 `FREEDOM_RELEASE_TEST_DISK_ROOT` 指向可寫的磁碟目錄；仍會保留
生產元件的磁碟與權限檢查，不會以略過測試或放寬 guard 取得成功。

真實 PG18 隔離驗證：先備妥 `verify.yml` 已釘選的 PostgreSQL 18 image，再執行
`node --import tsx deploy/shared-release/test/postgres-integration.mjs --source .`。這個 fixture 才使用 Docker；
發布元件本身不呼叫 Docker。案例驗證指定快照、隔離還原、截斷備份拒絕、串流失敗、
舊鎖互斥、失去鎖後停止與資料庫清理，並執行完整 DB／媒體備份還原；檢查快照後新增
媒體不混入、遠端損毀先於還原被拒絕、PUT 回覆遺失不重送，以及 policy UPDATE 已
提交但回覆遺失時的清理。已接入既有 deploy-preflight CI job，
重用既有 image。這仍不是 hosted staging 發布或正式資料的還原證據。

參考：[GitHub Environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)、
[關閉預設 Deployment 並保留 Environment](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/deploy-to-environment)、
[Cloudflare GitHub Actions 部署](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)。
