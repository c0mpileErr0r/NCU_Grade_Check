# 中央畢業審查系統（前端模擬版）

以原生 HTML、CSS 與 JavaScript 建置，依最終系統規格實作學生登入、個人資料、修課紀錄解析與確認、修業進度檢核及排課規劃。Firebase 尚未串接；登入和個人資料儲存使用瀏覽器本機模擬服務。

## 本機執行

在專案根目錄啟動靜態伺服器，再用瀏覽器開啟 `http://localhost:8000`：

```powershell
python -m http.server 8000
```

網頁使用相對路徑讀取課程與規則資料，不支援直接以 `file://` 開啟。按「以 Google 帳號登入」會使用示範帳號，不會連線到 Google。

## 課程資料

`data/1152/offerings.json` 是由 100 份 `offerings_1152_*.txt` 與 `sources.csv` 產生的可重建資料檔。更新來源文字後，於專案根目錄執行：

```powershell
node scripts/build-data.mjs
```

產生的資料會保留來源檔、來源頁、班次、學期、擷取日期、節次、開課狀態與分發條件。資料建置會核對每份檔案標示的班次數。

修業規則以 `Required_Subjects/{入學學年}/` 內的 JSON 為準；建置器會更新 `data/requirements-index.json`。若缺少相符年度或系所規則，介面顯示「待確認」，不跨年套用。

## 資料儲存與 Firebase 介接

`js/auth.js`、`js/data-store.js`、`js/course-service.js` 和 `js/rule-service.js` 將登入、個人資料存取、開課資料及規則載入分開。個人模擬資料只存於目前瀏覽器的 `localStorage`；原始貼上文字留在記憶體中，不持久化。要串接 Firebase 時，以 Firebase Authentication 與 Cloud Firestore 實作相同服務介面，並依規格設定 UID 權限與公共資料唯讀規則。

## 功能檢查

```powershell
node --test tests/logic.test.mjs
```

目前工作區只含 114 入學年企管系正規化規則，且 1152 開課資料的 2,148 個班次均標示「不開放初選」。前端因此會如實顯示規則待確認及沒有可行排課組合，不以模擬資料冒充可選課程。
