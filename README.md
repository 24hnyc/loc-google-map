# Tìm kiếm địa điểm Google Map

Ứng dụng chạy trên máy cá nhân để tìm địa điểm theo từ khóa hoặc URL tìm kiếm Google Maps. Có thể giới hạn theo tỉnh/thành hoặc xã/phường, xem lịch sử, dừng và tiếp tục một đợt tìm, lọc theo điểm sao và số lượt đánh giá, rồi xuất CSV.

## Chạy trên Windows

1. Cài Node.js 24 trở lên và tải bản Windows từ [Google Maps Scraper v1.21.0](https://github.com/gosom/google-maps-scraper/releases/tag/v1.21.0).
2. Đặt đường dẫn tới file `.exe` vừa tải. Trên máy cài lần đầu, chạy ba dòng cài Playwright. Sau đó chạy ứng dụng từ thư mục repo bằng PowerShell.

   ```powershell
   $env:LOC_GOOGLE_MAP_SCRAPER_EXE = 'C:\cong-cu\google_maps_scraper-1.21.0-windows-amd64.exe'
   $env:PLAYWRIGHT_INSTALL_ONLY = '1'
   & $env:LOC_GOOGLE_MAP_SCRAPER_EXE
   Remove-Item Env:PLAYWRIGHT_INSTALL_ONLY
   npm.cmd start
   ```

3. Mở [ứng dụng local](http://127.0.0.1:8791/). Nhập địa bàn và mỗi từ khóa trên một dòng, hoặc dán một URL dạng `https://www.google.com/maps/search/...`. Khi dùng URL tìm kiếm, có thể để trống ô từ khóa.

| Biến môi trường | Giá trị mặc định trên Windows |
| --- | --- |
| `LOC_GOOGLE_MAP_PORT` | `8791` |
| `LOC_GOOGLE_MAP_DATA_DIR` | `%LOCALAPPDATA%\LocGoogleMap\local-app-runs` |
| `LOC_GOOGLE_MAP_SCRAPER_EXE` | `%LOCALAPPDATA%\LocGoogleMap\google_maps_scraper-1.21.0-windows-amd64.exe` |

## Kiểm tra

Chạy `npm run check` và `npm test`. Bộ kiểm thử dùng địa điểm giả lập và thư mục tạm, không cần tải file scraper.

## Nguồn dữ liệu địa bàn

`src/administrative-data.mjs` chuyển đổi dữ liệu [Địa Chỉ Việt](https://diachiviet.com/du-lieu-mo/) sang danh sách mã và tên để tra cứu trong ứng dụng, theo giấy phép [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
