# 唬爛洨 hulansiao ｜ 簡報上的 850 萬差在哪裡？

社畜救星 12 天開源分享・第九天　·　Ted Huang　·　MIT

[瀏覽器試用](https://ted-h-com.github.io/hulansiao/#try) · [霧角烘焙範例報告](https://ted-h-com.github.io/hulansiao/reports/pitch-deck/hulan-report.html) · [原作](https://github.com/TED-H-com/hulansiao) · [English walkthrough](#english-walkthrough)

會議快開始了，你準備把廠商的營收抄進提案，卻在同一頁看到兩種金額。今天用虛構的霧角烘焙募資簡報練習。最後交給同事一張兩行的查核表，看看對方能不能找回你看的原文。

## 先驗自己

作者先用唬爛洨查了[這一版原作](https://github.com/TED-H-com/hulansiao/tree/a9f5432ea7fd1850d4c6f12e6deedb98bd82ea5f)，自測 0.8 分，圖卡取整為 1 分。唯一的 Low 提醒指向一件事，335 次提交集中在兩天內。這只說明能追溯的開發歷史很短。

![作者自測的分數及提交歷史提醒](../../apps/portal-web/public/art/skills/hulansiao/self-audit.webp)

作者提供的第九天分數表有 9 個公開專案，加上 1 個虛構對照 Ozzlewick。9 個專案都保留完整 Git 歷史，以每檔 5 MiB 的上限離線重跑，沒有啟用 AI，也都沒有 Critical 或 High。第 1、4、5 天的報告分別列出 24、25、22 筆按鈕處理的 Low 提醒。靜態檢查可能重複標記相同模式，請實際按一次再判斷。

![前九天實測分數與虛構對照，表尾的 Ozzlewick 分開看](../../apps/portal-web/public/art/skills/hulansiao/repo-scores.webp)

## 用虛構資料練習

先拿自己編的一句話試試。「這次有 50 人報名，12 人到場，到場率 60%。」在作者網站貼上文字，按「在本機查核文字」。先自己算一遍，12 除以 50 是 24%。用錯分母、打錯出席人數和打錯百分比，都可能造成同一個矛盾。下結論前還需要簽到表。

接著下載[固定版本的虛構簡報](https://raw.githubusercontent.com/TED-H-com/hulansiao/a9f5432ea7fd1850d4c6f12e6deedb98bd82ea5f/tests/fixtures/fixture_pitch_deck_forensics.pptx)，拖到「在瀏覽器中試用」。初次使用需要連網下載執行元件。也可以直接打開上方的範例報告。

![瀏覽器分頁中的拖檔區與文字練習入口](../../apps/portal-web/public/art/skills/hulansiao/drop-a-file.webp)

## 從 80 分回到兩筆原文

初查讀到 18 張投影片，列出 8 項發現。先挑兩筆能自己驗算的。

![霧角烘焙的初查結果為 80 分、8 項發現](../../apps/portal-web/public/art/skills/hulansiao/pitch-deck.webp)

| 回查位置 | 第一筆 | 第二筆 | 差額 | 帶去會議的問題 |
| --- | --- | --- | --- | --- |
| 第 5 頁與講者備忘錄 | 營收 3,800 萬 | 備忘錄 2,950 萬 | 850 萬 | 這兩筆金額各計到哪一天？ |
| 第 9 頁圖表與內嵌試算表 | 圖表 1,110 萬 | Sheet1!B5 為 980 萬 | 130 萬 | 圖表最後一次更新時用哪一版表格？ |

![第 5 頁的營收與講者備忘錄各有一筆來源](../../apps/portal-web/public/art/skills/hulansiao/speaker-notes.webp)

![圖表與工作簿 Sheet1!B5 相差 130 萬](../../apps/portal-web/public/art/skills/hulansiao/workbook.webp)

加分題。頁碼從 15 跳到 20。可以確認頁碼不連續，還得拿原稿確認是否缺頁。第 7 頁寫營收成長 85%，門市也從一家變兩家。要判斷原店業績，請另查同店銷售。

## 用安裝版重跑

準備 uv 和 Python 3.12 以上版本。依[繁中說明](https://github.com/TED-H-com/hulansiao/blob/a9f5432ea7fd1850d4c6f12e6deedb98bd82ea5f/README.zh-TW.md)從 main 安裝，舊標籤 v0.1.0 未涵蓋本篇使用的預覽功能。把範例另存為目前目錄的 deck.pptx。

```sh
uv tool install git+https://github.com/TED-H-com/hulansiao@main
hulansiao check deck.pptx
```

開啟 `hulansiao-out/hulan-report.html`。同一目錄另有 JSON、Markdown 與分享卡。main 會更新，若要比較結果，請一併記下執行版本、輸入檔和開啟的檢查項目。

檔案初查免金鑰，可離線執行。外部查證需要網路。公開 AI Demo 會把你確認送出的摘錄傳給示範服務與 Gemini，請用虛構內容。安裝版要完成 AI 雙審需設定金鑰。第二輪在看不到第一輪答案的情況下找反證，兩輪指向同一個問題和位置才採計。模型信心值最高 0.6，無法單獨觸發分數下限。

## 如何讀分數

唬爛指數為 0 到 100 分。80 分不代表有 80% 的內容不實，也不能用來判斷作者動機。遇到重複警示，先按原文位置和成因整理，再決定要問哪幾件事。分數低時也要查看哪些段落沒讀到、哪些主張仍待查證。

[原作驗證紀錄](https://github.com/TED-H-com/hulansiao/blob/a9f5432ea7fd1850d4c6f12e6deedb98bd82ea5f/docs/VALIDATION.zh-TW.md)記載第二組合成樣本初測找到 10 個錯誤中的 1 個，調整後重跑找出 10 個。真實文件的準確率仍待獨立量測。

## English walkthrough

Open the [fictional pitch deck report](https://ted-h-com.github.io/hulansiao/reports/pitch-deck/hulan-report.html). The local check found eight issues and returned a Hulan Score of 80 out of 100. The score summarizes the findings. It cannot tell you what percentage of the deck is false.

1. Slide 5 lists revenue of NT$38 million. Its speaker notes say NT$29.5 million. Ask which reporting periods explain the NT$8.5 million difference.
2. The chart on slide 9 shows NT$11.1 million. Cell `Sheet1!B5` in the embedded workbook shows NT$9.8 million. Ask which version supplied the chart.
3. Give a colleague just the two locations and differences. Can they reproduce both comparisons from the original file?

Use the [main branch instructions](https://github.com/TED-H-com/hulansiao/blob/a9f5432ea7fd1850d4c6f12e6deedb98bd82ea5f/README.md) for the preview features. Local file checks work offline after installation without a key. Submitting an excerpt for the optional public AI demo sends it to the demo service and Gemini. Use fictional data. Accuracy on real documents remains unmeasured.

原作 © 2026 TED-H-com，依 [MIT 授權](https://github.com/TED-H-com/hulansiao/blob/a9f5432ea7fd1850d4c6f12e6deedb98bd82ea5f/LICENSE)提供。
