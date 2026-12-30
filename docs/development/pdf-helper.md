# PDF Helper ｜ 把 Q3 改成 Q4，替委託單蓋一枚日期章

社畜救星 12 天開源分享・第六天　·　Ted Huang　·　v1.6.1　·　AGPL-3.0-only

[開啟 Page Studio 製章範例](https://teddashh.github.io/pdf-helper/#seals) · [本機版安裝指南](https://github.com/teddashh/pdf-helper/blob/v1.6.1/README.zh-TW.md#安裝) · [原作 GitHub](https://github.com/teddashh/pdf-helper) · [46 項工具目錄](../../apps/portal-web/public/art/skills/pdf-helper/zh-46-tools.webp) · [English walkthrough](#english-walkthrough)

收到三個檔案。季報標題要改，設計委託單要用印，供應商登記表要拿掉個資。先保留原件，拿虛構資料試一遍。

## 01　只剩 PDF，還能改標題嗎？

先在原稿試選「Q3」。有文字層的 PDF 可用本機版「文件轉檔」匯出 PPTX，開啟可編輯文字選項。在 PowerPoint 或 LibreOffice Impress 點進標題，把 Q3 改為 Q4，再對照原稿檢查字型、換行和位置。有些頁面會保留整張圖片，查轉檔報告就能找出來。

要整理表格，改選 Excel。有文字層的框線表格各自匯到一張工作表。掃描件先做 OCR，尤其要核對編號開頭的零、金額和小數點。

| [改簡報文字的示意圖](../../apps/portal-web/public/art/skills/pdf-helper/zh-01-slides.webp) | [十款印樣，用同四個字比一比](../../apps/portal-web/public/art/skills/pdf-helper/zh-02-styles.webp) |
| --- | --- |
| ![有文字層的 PDF 轉成簡報後，在標題將 Q3 改成 Q4](../../apps/portal-web/public/art/skills/pdf-helper/zh-01-slides.webp) | ![春日平安的十種字型，各有白文和朱文](../../apps/portal-web/public/art/skills/pdf-helper/zh-02-styles.webp) |

## 02–04　用瀏覽器做第一枚章

1. 在[製章範例](https://teddashh.github.io/pdf-helper/#seals)用「春日平安」比印樣。從右上往下讀。左邊白文是紅底留白，右邊朱文是紅色筆畫。
2. 選全字庫《說文解字》，按「用此款式製章」，輸入「陳小明印」。這四個字有七款字型可以完整顯示。古今字形有別，請逐字確認。缺字可以換字型，也可以選手寫簽名。
3. 選方章、白文、直排右起。開啟日期標記，同一天的民國 115 年與西元 2026 年可以切換。留空會在下載或定位時採用本機時間。
4. 用內建圖鑑或練習文件，指定頁碼，按「定位用印」，把章拖到空白處並調整寬度。按「套用」再下載，重開核對頁碼、金額與日期。也可以單獨下載透明底 PNG。

| 製章時先核對字型涵蓋率 | 把章移到委託人用印欄 |
| --- | --- |
| ![篆書與日期預覽，四個字有七款字型可用](../../apps/portal-web/public/art/skills/pdf-helper/en-03-create.webp) | ![移動圖層，調整印章寬度後按 Apply](../../apps/portal-web/public/art/skills/pdf-helper/en-04-place.webp) |

日期章和手寫簽名都是圖樣，沒有數位憑證。需要再移動圖層時可儲存專案。專案檔含完整原件和用印圖樣，交付時請選核對過的 PDF 副本。

## 05–06　檢查三頁騎縫章和對外附件

**騎縫章**　在本機版把一枚章分蓋到三頁右緣。依序排好設計委託單、交付規格、驗收確認單，錯開右邊頁緣，檢查三段能否拼成一枚完整的章。

**去識別化**　一般標註的黑框底下仍保留文字。用本機版「去識別化」預覽並移除不該交付的身分證字號、統編、信用卡號和車牌。另存副本，重開輸出檔，用相同規則再掃一次。範例從四筆變成零筆，僅代表這組規則未再命中。再做隱藏內容掃描與送件前檢核，人工檢查影像、附件、註解和漏辨的文字。

| 將三頁的印記拼起來核對 | 比較處理前和輸出後的同一份範例 |
| --- | --- |
| ![騎縫章分成三段，錯開頁緣後拼回完整印文](../../apps/portal-web/public/art/skills/pdf-helper/en-05-seam.webp) | ![虛構登記表複掃由四筆命中變成零筆](../../apps/portal-web/public/art/skills/pdf-helper/en-06-redact.webp) |

## 46 項本機工具

[開啟大圖](../../apps/portal-web/public/art/skills/pdf-helper/zh-46-tools.webp) · [搜尋作者的互動目錄](https://teddashh.github.io/pdf-helper/#catalogue)

**填單用印（7 項）**　01 填寫表單、02 製作印章、03 打字簽名、04 手寫簽名、05 用印與簽名、06 騎縫章、07 浮水印。

**檔案編輯（16 項）**　08 檔案合併、09 頁面整理、10 旋轉與裁切、11 頁面編輯器、12 頁首頁尾、13 拆分跨頁掃描、14 正反面交錯合併、15 騎馬釘小冊子、16 多頁合併、17 頁面加框、18 頁面尺寸統一、19 書籤與目錄、20 PDF 壓縮、21 找出空白頁與重複頁、22 掃描與翻拍修復、23 掃描拼合。

**內容處理（10 項）**　24 PDF 頁面視覺比對、25 擷取 PDF 內容、26 註解處理、27 文字辨識、28 字數統計、29 清單處理、30 文件問答與摘要、31 逐句翻譯、32 電子發票處理、33 乘車證明整理。

**格式轉換（6 項）**　34 辦公文件轉換、35 PDF 轉 PDF/A-2b、36 PDF 轉圖片、37 圖片轉 PDF、38 PDF 轉 Word、投影片、Markdown 或 Excel、39 Markdown 轉辦公文件。

**資安處理（7 項）**　40 去識別化、41 密碼與權限、42 文件內容資訊、43 隱藏內容掃描、44 文件差異比對、45 貼上文字比對、46 送件前檢核。

第 30 項文件問答（含摘要）及第 31 項逐句翻譯預設關閉。自行啟用並設定金鑰後，擷取的文字與提問會送到選用的模型服務。瀏覽器版首次使用字型會下載字型檔。請勿公開原件、真實印鑑、金鑰或含個資的截圖。

## English walkthrough

[Try the browser studio](https://teddashh.github.io/pdf-helper/#seals) · [Install the local tools](https://github.com/teddashh/pdf-helper/blob/v1.6.1/README.md#installation)

1. **Change one heading.** Start with a PDF that has selectable text. Export editable PPTX text boxes locally. Change Q3 to Q4 and check the layout. Some pages may stay as images. Run OCR on scans before working with tables.
2. **Compare ten styles.** Read 春日平安 down the right column, then the left. The pairs show white cutouts and red lettering.
3. **Make a practice seal.** Choose Shuowen, click “Use this style” and enter 陳小明印. Seven of the ten fonts support this example. Check each glyph and choose a date format.
4. **Place it.** Select a page, choose “Position on PDF”, drag the seal clear of the amount, set the width and apply. Download and reopen the PDF.
5. **Check the page order.** The local app splits one seal across the three right edges. Fan the pages and check that the pieces line up.
6. **Review the export.** Use local redaction. A black annotation leaves the text underneath. The sample went from four matches to zero under the same rules. Review the exported file for missed text, images and attachments.

The browser studio handles the seal exercise. The local installation includes 46 tools. Optional Q&A, summaries and translation send extracted text to your configured provider when enabled.

## 來源與授權

[PDF Helper v1.6.1 原始碼](https://github.com/teddashh/pdf-helper/tree/6f4f5c895ddb2a7f98eeee87e2bf4ed4ffd17ed8) · [AGPL-3.0-only](https://github.com/teddashh/pdf-helper/blob/v1.6.1/LICENSE) · [字型與第三方來源](https://github.com/teddashh/pdf-helper/blob/v1.6.1/UPSTREAMS.md)

英文 03–06 圖由 Ted Huang 提供。繁中圖解依作者提供的範例與目錄編排，十款印樣採用[原作圖檔](https://github.com/teddashh/pdf-helper/tree/v1.6.1/docs/seals)。全字庫《說文解字》字型來自數位發展部 [CNS11643 中文標準交換碼全字庫](https://www.cns11643.gov.tw/)。各字型依原授權使用。
