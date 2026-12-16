# 中央大學畢業審查系統

本專案是以原生 HTML、CSS 和 JavaScript 製作的前端模擬系統，提供中央大學學生整理修課紀錄、查看修業進度及規劃課表。系統結果僅供自助參考，不等同校方正式畢業審定，也不會代替選課或保留名額。

## 線上體驗

[開啟中央畢業審查系統](https://c0mpileerr0r.github.io/NCU_Grade_Check/)

## 功能

- **個人資料**：設定入學年度、系所，以及已申請的輔系、微學程、學分學程或領域專長。
- **修課紀錄**：貼上修課紀錄表格文字、預覽辨識結果，再確認並儲存；匯入時會檢查必要欄位及重複紀錄。
- **修業進度**：依入學年度及系所載入相符規則；111 學年度起入學的大學部另顯示校定共同必修門檻與來源依據。
- **排課規劃**：以 1152 學期開課資料產生課表參考；未納入班次會優先標示已申請學程尚缺課程。固定課程區可搜尋課號、課名或開課單位，手動加入班次作為試排固定課程；加入的班次會占用時段與學分，可隨時移除，不會修改修課紀錄或選課狀態。本學期應修必修預設勾選納入，使用者可逐門取消；取消後不列入必修優先涵蓋及完成數，仍可能在符合一般候選條件時排入。這些排課偏好會儲存在目前瀏覽器。
- **資料來源**：保留課程來源檔、開課單位、擷取日期及規則檔路徑，方便追溯與更新。

## 本機執行

請在專案根目錄啟動靜態伺服器，再以瀏覽器開啟 `http://localhost:8000`：

```powershell
python -m http.server 8000
```

不需要安裝 npm 套件。系統以相對路徑載入 JSON 和文字資料，請透過本機伺服器開啟，不支援直接使用 `file://`。未設定 Firebase 時，登入按鈕會使用示範帳號，不會連線至 Google。

## 資料範圍與限制

- `Major/` 收錄 112 至 115 入學年度的系所修業規則；`Major/校定必修/共同必修_111起.json` 整理111學年度起適用的大學部共同必修規定。系所規則只套用相同入學年度，不會以其他年度代替。
- 輔系、微學程、學分學程及領域專長清單與規則來源分別收錄於 `Minor/`、`Micro_Program/`、`Credit_Program/` 和 `Fields_of_Specialty/`。各資料目錄的 README 說明其來源與更新方式。
- 目前排課資料只有 1152 學期。`data/1152/offerings.json` 由 100 份來源文字檔整理，含 843 個班次，擷取日期為 2026-12-07。
- 目前的排課預覽會暫時將所有班次視為「開放初選」；這是模擬假設，不代表校方的實際開放狀態。名額不是即時資料，排課結果不保證能選上。
- 系定及院定必修會依目前可確認的規則優先安排；一般候選會檢查可判讀的分發條件、時段和避開節次。無法判讀或尚未確認的規則、抵免、替代課程及學程擇修條件仍需人工核對，介面可能標示「待確認」。
- 修課紀錄以貼上文字方式匯入，辨識結果需先檢查再儲存。未知課號只會依目前收錄的 1152 學期開課資料判斷；其他學期尚無完整課程目錄。登入不會驗證校籍；請勿輸入密碼或不必要的敏感個資。

## 資料儲存與 Firebase

預設使用瀏覽器 `localStorage` 儲存登入示範狀態、個人資料、修課紀錄及排課偏好。換瀏覽器或清除網站資料後，這些本機資料不會保留。

若要啟用 Firebase，需在載入 `js/app.js` 前提供 `globalThis.NCU_FIREBASE_CONFIG`，內容包含 Firebase Web App 的 `apiKey`、`authDomain`、`projectId` 和 `appId`。設定完成後，登入使用 Firebase Google Authentication，修課紀錄同步至 Cloud Firestore 的 `users/{uid}/courseRecordBooks/current`；個人資料和排課偏好仍儲存在目前瀏覽器。請先在 Firebase 專案啟用 Google 登入、加入網站授權網域，並設定只允許使用者存取自己 UID 路徑的 Firestore 規則。Firebase SDK 透過 CDN 載入，因此啟用時需要網路連線。

## 更新資料

重新整理開課資料前，先更新 `data/1152/` 中的 `offerings_1152_*.txt` 與 `sources.csv`，再於專案根目錄執行：

```powershell
node scripts/build-data.mjs
```

此腳本會重建 `data/1152/offerings.json`，並同步重建修業規則索引。它不會自行連線下載開課資料。

只需重建修業規則索引與按學年度載入的主修系所清單時，執行：

```powershell
node scripts/build-requirements-index.mjs
```

此腳本會從 `Major/{學年度}/` 重建 `data/requirements-index.json`，並產生 `data/major-departments/{學年度}.json`。個人資料頁會在選擇入學學年後載入對應清單。

學程與專長資料的來源、建置腳本及更新指令，請參閱 `Minor/README.md`、`Micro_Program/README.md`、`Credit_Program/README.md` 和 `Fields_of_Specialty/README.md`。

## 專案結構

```text
中央畢業審查系統/
├── index.html                     # 系統頁面
├── styles.css                     # 版面與樣式
├── js/                             # 登入、資料、規則、匯入及排課邏輯
├── logo/                           # Logo 圖檔
├── data/1152/                      # 開課來源檔及整理後的開課資料
├── data/requirements-index.json    # 修業規則索引
├── Major/{入學年度}/               # 各年度系所修業規則
├── Major/校定必修/                 # 校定共同必修規定 JSON
├── Minor/                          # 輔系資料
├── Micro_Program/                  # 微學程資料
├── Credit_Program/                 # 學分學程資料
├── Fields_of_Specialty/            # 領域專長資料
├── scripts/                        # 開課資料與修業規則索引建置工具
└── tests/                           # 邏輯測試
```

## 執行邏輯測試

使用 Node.js 執行：

```powershell
node --test tests/logic.test.mjs
```
