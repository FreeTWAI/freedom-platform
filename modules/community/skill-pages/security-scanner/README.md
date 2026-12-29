# AI Security Scanner｜客戶寄來資安問卷，你答得出來嗎？

**社畜救星 12 天開源分享・第 4 天**　｜　作者 Ted Huang　｜　[自由工坊技能書](https://freetwai.com/development/skills/security-scanner)　｜　[English](#english)

客戶問「這次所有系統都檢查過了嗎？」你打開報告，失敗 0 項，逾時也 0 項。游標停在「是」那一格，先等一下。往下一行看，還有 5 項沒測。

AI Security Scanner 把不同工具的結果整理成一份中英文 HTML 報告。這次只用兩份公開範例，練習回覆問卷和寫進度。用瀏覽器就能讀，不用安裝，也不用提供公司資料。

## 一張問卷，先看三個地方

打開[繁中遮蔽版報告](https://ted-h-com.github.io/ai-security-scanner/samples/v0.9.1/sample-report-redacted-zh-TW.html)。這是 v0.9.1 的**模擬資料**，公司名稱、帳號與情境都是虛構的。

| 客戶問什麼 | 在報告哪裡看 | 這份範例能回答到哪裡 |
| --- | --- | --- |
| 這次查了多少？ | 重點摘要 | 選了 11 個對象，其中 10 個有完成紀錄，合計完成 27 項檢查。 |
| 哪些要先交給團隊？ | 問題的嚴重程度分布 | 54 個問題中有 3 個嚴重、19 個高風險。報告把 MCP 工具權限過大排在第一。 |
| 哪些還沒有結論？ | 需要留意的內容 | 5 項未測，另有 1 項沒有判定。例如 AWS 只涵蓋身分與存取管理，其他服務仍待確認。 |

**為什麼介紹頁寫 62，報告裡卻是 54？** 25 個工具一共回報 62 筆原始發現。同一件事可能有好幾個來源，報告把相關紀錄放在同一張問題卡，總共 54 張。另外 42 筆是盤點紀錄，分開計算。

<details>
<summary>對照英文版的摘要與長條圖（作者提供的第 5 張圖卡）</summary>

下圖保留作者提供的 v0.8.1 範例截圖。新版的問題總數與分級相同。

![模擬報告中，嚴重 3、高 19、中 13、低 3、資訊 2、未知 14，合計 54 個問題。](sample-summary-en.png)

</details>

### 試著回一句給客戶

> 本次範例涵蓋 11 個對象，其中 10 個有完成紀錄，共完成 27 項檢查。仍有 5 項未測，另有 1 項待判讀，目前無法確認全部項目都已完成。

這句話只適用於上方的模擬資料。實際回覆時，請填入自己的核准範圍、日期與紀錄。若問卷問的是「有沒有定期檢查」，單次報告還需要搭配歷次紀錄。

## 從 13 個變成 8 個，修好了 5 個嗎？

換看[另一個小型示範專案的實測對照](https://ted-h-com.github.io/ai-security-scanner/check-fixes-demo.html?lang=zh-TW)。先把第一次的 13 個問題分成兩堆。第二次還看得到 7 個，另外 6 個這次沒再看到。再把這次新出現的 1 個加回去，才是現在的 8 個。

**進度可以這樣寫**　「本次仍有 7 個舊問題，另新增 1 個。上次有 6 個這次未再出現。」只寫「少了 5 個」，接手的同事就會漏掉那個新問題。

## 交出去之前

[比較兩種報告](https://ted-h-com.github.io/ai-security-scanner/sample-reports.html?lang=zh-TW)。給外部讀者看，先檢視遮蔽版還有哪些可辨識資訊。完整揭露版會保留系統名稱、網址和帳號等細節，限適合的收件人閱讀。範例兩版都會隱藏密碼和金鑰。只分享已獲授權的內容。客戶要求正式稽核時，另依約定提供所需證明。

## English

**Can you answer a security questionnaire?** Open the [redacted sample](https://ted-h-com.github.io/ai-security-scanner/samples/v0.9.1/sample-report-redacted-en.html). It shows zero failures and zero timeouts. Look one row lower and you’ll see five untested areas. One more check has no verdict.

The sample uses fictional data. Ten of the eleven selected assets have at least one completed check, for 27 completed checks in all. The report groups 62 raw findings into 54 problems. Of those, 3 are critical and 19 are high severity. The 42 inventory records are counted separately.

In a [separate demo project](https://ted-h-com.github.io/ai-security-scanner/check-fixes-demo.html?lang=en), the total fell from 13 to 8. Six previous problems no longer appeared, seven remained and one was new. That last detail disappears if you report only the net change.

---

[原作與貢獻者](https://github.com/TED-H-com/ai-security-scanner) · [v0.9.1 版本紀錄](https://github.com/TED-H-com/ai-security-scanner/releases/tag/v0.9.1) · [原作授權 Apache-2.0](https://github.com/TED-H-com/ai-security-scanner/blob/15c495c9c9f368679870f2d32e06d79ba8c4268f/LICENSE)
