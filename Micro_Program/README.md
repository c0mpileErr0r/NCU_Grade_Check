# 中央大學微學程資料

本目錄依 `Credit_Program` 的根目錄排列方式整理官方微學程清單與課程規劃文件。清單列有 18 個微學程，每份來源 PDF 轉成同檔名的可搜尋文字檔；官方 PDF 網址保留在索引與來源 CSV 中。

## 檔案

- `programs.json`：微學程名稱、編號、代碼、開設單位、課程規劃 PDF 來源及本機文字檔索引。
- `sources.csv`：每個微學程一列的來源清單。
- `source_page.html`：微學程列表頁擷取快照。
- `0001.txt` 至 `0018.txt`（依網站代碼命名）：逐頁擷取的課程規劃文字，來源 PDF 網址與頁數列於檔案開頭。
- `other_info_2065.*`、`other_info_2066.*`：前兩個微學程的補充資訊頁面 HTML 快照與可搜尋文字。
- `build_data.py`：重新下載來源頁、課程規劃 PDF 和補充頁並重建索引與文字檔；需要 Python 與 `pypdf`。

來源頁：[微學程列表](https://course.ncu.edu.tw/p/412-1014-1239.php?Lang=zh-tw)。清單提供的 PDF 為課程規劃資料，選課與申請規定以官方來源頁及各補充頁為準。第二個微學程的清單名稱含「與」，補充頁標題未含該字；索引保留兩種原文並標記標題差異。

重新整理：

```powershell
python Micro_Program/build_data.py
```
