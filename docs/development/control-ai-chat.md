# Control AI Chat｜一封會議提醒，為什麼只剩下 [EMAIL]？

**社畜救星 12 天開源分享・第 5 天**　作者 **Ted Huang**

[開啟繁中聊天室](https://ted-h-com.github.io/Control-AI-Chat/demo/?lang=zh-TW)　·　[看八步圖解](https://ted-h-com.github.io/Control-AI-Chat/demo/tour.html?lang=zh-TW)　·　[GitHub 原作](https://github.com/TED-H-com/Control-AI-Chat)　·　[English](#english)

週五的設計審查從下午兩點改到三點。你請 AI 幫忙寫一句親切的提醒。它需要知道新的時間，至於收件人的信箱呢？

打開 Ted Huang 的 Control AI Chat，試著送出兩則內建訊息。一則會留下改期通知，另一則會停在聊天室。接著換到管理員的視角，看看同一筆請求留下哪些紀錄。

> **這堂練習免登入、免安裝，不用金鑰。** 請用內建範例或虛構資料。展示頁使用預錄回答和模擬用量，自訂文字只在瀏覽器檢查。請在同一分頁操作，重整會還原示範資料。

## 1　留下時間，遮掉信箱

在「聊天室」點 **會議提醒**，選一個供應商，再按 **送出**。找出「已遮蔽 1」，讀一遍提問和預錄回答。兩處都保留了 `[EMAIL]`，下午兩點改到三點的意思也還在。

## 2　換成機密文件，查出哪條規則生效

點 **機密文件** 再送出。這次畫面顯示「訊息未傳送」。開啟 **稽核紀錄**，點最新一筆「內容已阻擋」，在「已套用的政策」找出 **機密分級標頭**。再看下方「清理後的提示詞」，這筆事件沒有相關提示詞。

有人問「能查到什麼？」你可以指出時間、行為人、處置和規則。別承諾能從紀錄還原同事貼過的每個字。

## 3　讀懂後台數字

切到 **管理後台**，把「遭阻擋的要求數」和「待核准要求數」分開看。下圖的 543 筆要求中，2 筆遭阻擋、0 筆待核准。畫面上的 US$18.24 是示意金額。你剛才的操作可能讓顯示的數字不同。

| ① 會議提醒 | ② 阻擋原因 | ③ 用量總覽 |
| :---: | :---: | :---: |
| [![提問與預錄回答都保留 EMAIL 佔位符](../../apps/portal-web/public/art/skills/control-ai-chat/meeting.webp)](../../apps/portal-web/public/art/skills/control-ai-chat/meeting.webp) | [![機密分級標頭命中一條規則，處置為阻擋](../../apps/portal-web/public/art/skills/control-ai-chat/audit.webp)](../../apps/portal-web/public/art/skills/control-ai-chat/audit.webp) | [![唯讀示範總覽列出要求、使用者、支出及預算](../../apps/portal-web/public/art/skills/control-ai-chat/admin.webp)](../../apps/portal-web/public/art/skills/control-ai-chat/admin.webp) |

*點圖可放大。操作截圖由 Ted Huang 提供，僅供本書示範，圖中品牌及圖示權利歸原權利人。*

**換你做決定。** 回到聊天室，試「草稿警告」和「等待審核」。哪一筆可以由寄件人確認？哪一筆要交給另一個人？把下面這句話補完，就有一條能拿去和同事討論的規則。

> 我們可以把＿＿交給 AI 整理。遇到＿＿先遮蔽，遇到＿＿就暫停，交給＿＿核准。

## 人和程式，哪些請求管得到？

自架版可以讓同事透過網頁聊天，也能讓相容的程式透過 API 閘道提出請求。管理者依群組設定可用模型，替程式核發可撤銷的金鑰，限制模型、工具或附件權限。只有走這套服務、套用對應政策的流量才在管理範圍內。

| 團隊想知道的事 | 可以核對的設定 |
| --- | --- |
| 內容要查什麼？ | 個資、密碼與金鑰、原始碼、文件分級標頭，以及文字中試圖改變指令的內容。偵測可能漏判。 |
| 命中規則後怎麼辦？ | 允許、標記後放行、遮蔽、替換、警告、阻擋或要求核准。警告由傳送者確認，核准交給審核人員。 |
| 帳怎麼算？ | 呼叫前先保留預算，回覆後按用量結算。實際費用高於保留額時會標示待對帳。 |
| 紀錄留什麼？ | 可追查處置結果。雜湊鏈有助檢查紀錄是否遭更改，缺少外部錨點時，無法保證偵測整庫改寫。 |

**醜話說在前面**　自架要自己維護、備份和管理供應商金鑰。使用外部模型時，通過政策的文字仍會送到所選供應商。展示頁沒有即時推論、真實帳單、檔案上傳或正式發鑰功能。

## English

**What does an AI need to reschedule a meeting?** [Open the demo](https://ted-h-com.github.io/Control-AI-Chat/demo/?lang=en) and use the built-in meeting reminder. The recorded reply keeps the time change from 2 to 3 p.m. and shows `[EMAIL]` in place of the address. Try the confidential document next. Open the newest blocked event in the audit log and identify the rule that stopped it.

The demo uses simulated activity and recorded replies. Use fictional data only. In a self-hosted workspace, policies apply to requests routed through the service. Approved content can still reach the selected provider. Audit events show decisions and may omit the original text.

---

[繁中原作說明](https://github.com/TED-H-com/Control-AI-Chat/blob/211447e4bfac180c2ba4e05733db9959095192af/README.zh-TW.md) · [管理後台示範](https://ted-h-com.github.io/Control-AI-Chat/demo/?lang=zh-TW&admin=1) · [程式碼 MIT 授權](https://github.com/TED-H-com/Control-AI-Chat/blob/211447e4bfac180c2ba4e05733db9959095192af/LICENSE)
