# 中央大學領域專長資料

`current/` 收錄教務處「各單位選修辦法」頁面的領域專長清單，依 `Credit_Program` 的來源可追溯方式整理。來源頁未標示整份清單適用的學年度，因此資料以 `current` 標示擷取時的現行清單，不推定為特定年度。

## 檔案

- `current/fields.json`：66 個領域專長的結構化索引，含中英文名稱、所屬學院、負責單位、聯絡教師、頁面註記、官方選修辦法網址及文字檔路徑。
- `current/sources.csv`：每個領域專長一列的來源清單。
- `current/source_page.html`：官方清單頁面的擷取快照。
- `current/rules/`：66 份官方選修辦法 PDF 原檔。
- `current/text/`：逐頁文字擷取檔；索引保留 PDF 網址，規定以官方 PDF 為準。
- `current/*.txt`：同一批文字檔的平鋪副本，配合 `Credit_Program/115` 現有檔案排列方式。
- `build_data.py`：重新擷取來源頁、下載 PDF 並重建索引和文字檔；需要 Python 與 `pypdf`。

來源頁：[各單位選修辦法](https://course.ncu.edu.tw/p/412-1014-1242.php?Lang=zh-tw)。來源頁中「腦與心智科學」的 PDF 連結標題誤標為「生物科技」；索引保留原始連結標題並標記不符，PDF 本文確認是「腦與心智科學」。

重新整理：

```powershell
python Fields_of_Specialty/build_data.py
```
