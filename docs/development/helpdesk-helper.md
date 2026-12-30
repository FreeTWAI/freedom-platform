# Helpdesk Helper ｜ 同事只說「不能用」，你先問什麼？

社畜救星 12 天開源分享・第七天　·　報修接線員　·　Ted Huang　·　v0.4.2　·　MIT

[打開互動示範](https://teddashh.github.io/helpdesk-system/#demo) · [看圖文導覽](https://teddashh.github.io/helpdesk-system/#tour) · [本機示範說明](https://github.com/teddashh/helpdesk-system/blob/v0.4.2/docs/demo.md) · [原作 GitHub](https://github.com/teddashh/helpdesk-system) · [English walkthrough](#english-walkthrough)

早上九點，Kai 說螢幕一直閃。你問「拔掉擴充座，直接接螢幕也會閃嗎？」他說直連就正常。這一問，讓下一班客服知道先從哪裡查，也讓 Kai 有辦法先開完早會。

跟著這本技能書，換兩個身分走完一次報修。完成時，Kai 會看到一則清楚交代「現在怎麼工作、接下來誰來處理」的回覆。

| 想試什麼 | 到哪裡試 | 可以看見什麼 |
| --- | --- | --- |
| 先看設備與部門怎麼分 | [圖文導覽](https://teddashh.github.io/helpdesk-system/#tour)與[工作區範本](https://teddashh.github.io/helpdesk-system/#templates) | 看虛構工單、設備履歷和九種工作區範本。 |
| 親手報修再回覆 | [瀏覽器互動示範](https://teddashh.github.io/helpdesk-system/#demo) | 免登入、免金鑰。依關鍵字顯示範例，操作留在分頁中，不寄信、不呼叫模型，也不會開真工單。 |
| 確認換帳號後能看到什麼 | [Docker Compose 本機示範](https://github.com/teddashh/helpdesk-system/blob/v0.4.2/docs/demo.md) | 兩個示範帳號共用獨立的 PostgreSQL 資料庫，可以真正寫入示範紀錄。 |

## 01　先找一篇能用的文章

切到繁體中文，選「Wi-Fi 斷線」再按「搜尋知識庫」。Kai 找到的是 **KB-014 第 3 版**。先確認連的是 Staff 網路，再記下地點和最後斷線時間。自架版的引用可以追到文章版本與行號，回覆前先看文章有沒有更新。

![申請人查到 Wi-Fi 文章 KB-014，畫面附上版本及建議](../../apps/portal-web/public/art/skills/helpdesk-helper/evidence.webp)

## 02　沒有合用的文章，怎麼轉交？

換成「螢幕閃爍」，再按「搜尋知識庫」。這次應該看到「找不到相關文章」。按「草擬工單」，讓客服接手。

![查詢螢幕閃爍沒有結果，可選擇草擬工單](../../apps/portal-web/public/art/skills/helpdesk-helper/handoff.webp)

選 **IT-2418 擴充座**。主旨寫「使用擴充座時螢幕閃爍」，把下面兩句放進補充說明，再按「模擬轉交 IT」。

> 今天上午九點開始。拔掉擴充座，直接接螢幕就正常。

![報修單帶入擴充座編號，並補上時間和直連結果](../../apps/portal-web/public/art/skills/helpdesk-helper/draft.webp)

## 03　換你接手這張工單

客服 Jo 打開 **DEMO-104**，先核對設備和 Kai 已經試過的辦法。直連正常是一條線索，還不能確定擴充座壞了。把草稿改成具體的下一步。

> Kai 您好，謝謝您先試過直連螢幕。請先用直連方式工作，我會安排替換擴充座，再跟您確認畫面是否穩定。

![Jo 核對設備、問題和回覆草稿](../../apps/portal-web/public/art/skills/helpdesk-helper/review.webp)

按「核准示範回覆」。回到申請人畫面，逐句比對 Kai 看到的回覆。確認內容相同，就走完一次交接。按「重設」可再練一次。

![申請人畫面顯示剛才核准的回覆](../../apps/portal-web/public/art/skills/helpdesk-helper/posted.webp)

## 04　如果整層樓都報修呢？

接下來三張是作者的圖文導覽，與前面的互動練習分開。

**從設備找回前情。** 另一台筆電 IT-2406 有兩張相關工單。對照保固日期、維修紀錄和前次對話，看看還有哪些問題值得問。

![IT-2406 筆電的設備履歷及兩張工單](../../apps/portal-web/public/art/skills/helpdesk-helper/history.webp)

**從三張工單整理一次事故。** 會議室、接待區、二樓都說 Wi-Fi 斷線。先比對時間和影響範圍，確認有關聯才連到同一個重大事件。每個事件最多連結 100 張處理中的非匯入工單。客服可以私下記錄診斷，公開進度要先核對工單編號，再分別回覆。解決事件會保留各張工單的狀態。

![重大事件將三處的 Wi-Fi 報修列在一起，另有客服筆記和公開進度](../../apps/portal-web/public/art/skills/helpdesk-helper/incident.webp)

**交給另一個部門。** 切到人資範本，先看兩份表單各收哪些資料。若要讓人資接手，哪些人需要看到申請內容？依[工作區說明](https://github.com/teddashh/helpdesk-system/blob/v0.4.2/docs/workspaces.md)核對成員與角色。

![人資工作區範本及兩份服務表單](../../apps/portal-web/public/art/skills/helpdesk-helper/workspaces.webp)

## 05　在本機用兩個帳號交接

準備 Docker Engine、Docker Compose、OpenSSL，保留本機連接埠 3411。首次建置需要網路。只用虛構資料。

1. 取得[原作 v0.4.2](https://github.com/teddashh/helpdesk-system/tree/v0.4.2)，在專案根目錄執行 `./scripts/demo.sh`。用獨立的瀏覽器設定檔開啟 [127.0.0.1:3411](http://127.0.0.1:3411)。帳密由本機產生，請勿貼進工單或截圖。
2. 用客服 Jo 的帳號檢查 VPN 錯誤 E90984 工單、筆電 IT-2406 與引用文章，寫一則公開回覆。
3. 登出，換 Kai 登入核對回覆。搜尋「VPN 設定」，再追問「VPN error E90984」。找出文章能回答的部分和需要轉人工的部分。
4. 執行 `./scripts/demo.sh down` 停止服務並保留示範紀錄。正式自架另依[安裝指南](https://github.com/teddashh/helpdesk-system/blob/v0.4.2/README.zh-TW.md)操作，預設使用 3410，初始資料庫沒有範例工單。

### 正式導入前先核對三件事

- **誰能寫入？** [MCP](https://github.com/teddashh/helpdesk-system/blob/v0.4.2/docs/mcp.md) 依授權讀取或提出變更。每筆寫入都要金鑰持有人登入瀏覽器，在「Agent 工具」核對後選「核准並套用」。提案限用一次，15 分鐘後到期，期間工單若有新動作，請重新核對再提案。
- **哪些資料會離開？** 工單、資產與知識庫搜尋可獨立運作。若啟用 AI 生成，問題、相關工單文字、對話上下文和文章摘錄會送至指定的 OpenAI 相容服務。先確認資料範圍、每日和每月上限。Entra、Teams 與電子郵件要分別設定。
- **匯入前後是否一致？** 從 Snipe-IT 搬移資產，先看[對帳預覽](https://github.com/teddashh/helpdesk-system/blob/v0.4.2/docs/migration.md)。匯入時重新計算的指紋若不符，系統會停止。確認來源變更，再重做預覽。

## English walkthrough

Open the [interactive demo](https://teddashh.github.io/helpdesk-system/#demo). Look up the Wi-Fi problem and check the revision on KB-014. Switch to the flickering monitor. When there is no matching article, draft a ticket for dock IT-2418. Mention that the issue started at 9 a.m. and the display works when connected directly. As Jo, review DEMO-104, offer a temporary workaround and name the next action. Approve the sample reply and check what Kai sees.

The public exercise stays in the tab. It sends no email and makes no model calls. Use the [tour](https://teddashh.github.io/helpdesk-system/#tour) for device history and major incidents, or the [local Docker demo](https://github.com/teddashh/helpdesk-system/blob/v0.4.2/docs/demo.md) for a two-account handoff backed by an isolated database.

## 來源與授權

原作為 Ted Huang 的 [Helpdesk Helper v0.4.2](https://github.com/teddashh/helpdesk-system/tree/3daaf6ca1d46e576e7117d04c07e51987397ba10)。前五張畫面來自公開互動示範，後三張取自該版本的 [site 圖庫](https://github.com/teddashh/helpdesk-system/tree/3daaf6ca1d46e576e7117d04c07e51987397ba10/site)。人物和設備均為示範資料。

<details>
<summary>MIT License</summary>

MIT License

Copyright (c) 2026 teddashh

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

</details>
