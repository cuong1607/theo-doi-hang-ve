# GPT-6 Luna cho trợ lý nội bộ OA

## Trạng thái

Đã thêm nhà cung cấp OpenAI qua Responses API; model mặc định `gpt-6-luna`.
Khóa API chỉ đọc trên server, không đưa vào trình duyệt, URL, Git hoặc log.
Cấu hình mặc định hiện có vẫn giữ nguyên; không tự bật chia sẻ dữ liệu.
Khóa OpenAI đã được chủ dự án thêm vào Vercel Production ngày 12/12/2026;
không lưu khóa trong repository. Chủ dự án đã phê duyệt cụ thể phạm vi dữ liệu
và đích OpenAI trước khi bật `AI_DATA_SHARING_POLICY=full`.
Kiểm thử API giả không được coi là gọi GPT thật thành công.

## Bật thử sau khi có khóa

Thêm `OPENAI_API_KEY` dạng Secret cho Production trong Vercel. Không gửi khóa
qua chat hoặc commit. Sau khi có khóa, đặt:

```env
AI_PROVIDER=openai
OPENAI_MODEL=gpt-6-luna
AI_ENABLED=true
AI_SYSTEM_OA_ENABLED=true
AI_DATA_SHARING_POLICY=full
AI_REQUEST_TIMEOUT_MS=20000
```

`full` cho phép gửi câu hỏi và kết quả công cụ được cấp quyền tới OpenAI để
chọn công cụ và phân tích; không mở quyền đọc SQL, ghi nghiệp vụ, đọc thông tin
khách hàng trong đơn Shopee hoặc bỏ kiểm tra nguồn/số liệu. Nếu giữ `none`,
trợ lý vẫn trả lời theo quy tắc và không gọi model. Hạn mức mặc định là 50 lần
gọi model/ngày toàn hệ thống, 20 lần/người/ngày; một câu hỏi có thể dùng hai
lần gọi (định tuyến và tổng hợp). Báo cáo thường chỉ gọi phần định tuyến;
phần trình bày vẫn theo mẫu đã duyệt để giữ mã/ngày hóa đơn. Chỉ yêu cầu
phân tích, so sánh, giải thích mới dùng model tổng hợp thêm. Gói ChatGPT không thay cho thanh toán API.

Mỗi request dùng `store:false`, không bật web/file search hay công cụ có phí
khác. Điều này không đồng nghĩa không lưu dữ liệu ở mọi tầng của OpenAI:
https://developers.openai.com/api/docs/guides/your-data

Với khóa ở môi trường local, thử kết nối một lần, không dùng số liệu thật:

```powershell
node --env-file=.env.local scripts/ai/check-openai.ts
```

Không có SDK retry ngầm; retry chung chỉ áp dụng lỗi mạng/5xx có giới hạn.
Auth/quota/timeout hoặc câu trả lời sai schema không được lặp gọi tự động.
Không qua kiểm tra nguồn/số liệu thì dùng lại báo cáo xác định từ dữ liệu gốc.

## Nhóm GMF duy nhất

Đặt `ZALO_OA_GMF_ENABLED=true` sau khi OA/App đã cấp quyền quản lý nhóm và bật
webhook `user_send_group_text` về `/api/zalo/webhook`. Gửi `/ai <câu hỏi>` hoặc
mention OA bằng chức năng của Zalo. Tin trò chuyện thường và tin OA tự gửi
không kích hoạt bot. Người dùng phải LINK ở chat riêng; không tiêu thụ mã LINK
trong nhóm. Tin từ người chưa liên kết không được dùng để đọc dữ liệu nghiệp vụ.

Server kiểm tra mỗi lượt hỏi: OA quản lý đúng một nhóm đang enabled, ID webhook
khớp nhóm đó, danh sách thành viên đầy đủ và có người gửi. Nếu OA có nhiều nhóm,
quyền API thiếu hoặc danh sách thành viên bị cắt thì không trả báo cáo nghiệp vụ.
Riêng API thành viên trả -501 sau khi đã xác minh đúng nhóm duy nhất: cho
phép câu hỏi kiến thức chung qua GPT, với danh sách công cụ nghiệp vụ/shop
rỗng. Không dùng lỗi này làm quyền để đọc hay gửi báo cáo nội bộ.
Hiện hỗ trợ đọc đầy đủ tối đa 100 thành viên; nhóm lớn hơn bị từ chối.

Báo cáo nhóm chỉ dùng quyền chung của mọi thành viên đang hoạt động và liên
kết. Shopee còn yêu cầu mọi thành viên đều có quyền admin theo rollout hiện tại
và chỉ truy vấn phần giao shop được tất cả cấp quyền. Thành viên chưa liên kết
hoặc thiếu quyền thì chỉ còn công cụ kiến thức chung, không công khai báo cáo.
Không tự thay quyền admin của OA hoặc vai trò nhóm trên Zalo.

Ngữ cảnh chỉ gồm tối đa bốn câu hỏi trước của chính người gửi trong cùng luồng,
từ thời điểm liên kết hiện tại. Không dùng câu trả lời/số liệu cũ làm quyền truy
cập hoặc số liệu hiện tại; mỗi lần hỏi đọc và kiểm tra quyền công cụ lại.
Luồng nhóm và riêng được tách; lịch sử Personal không được nhập vào đây.

## Database và xác minh

Migration `00087_openai_system_audit.sql` chỉ thêm nhãn `openai` vào ràng buộc
nhật ký, không sửa/xóa bản ghi. Cần áp dụng trước khi bật OpenAI để giữ audit.
Sau khi có khóa: chạy probe, redeploy, kiểm tra câu hỏi thật trong OA riêng và
GMF, xác minh `planner/synthesis=openai`, xác nhận gửi từ Zalo và hạn mức.

Tài liệu: https://developers.openai.com/api/docs/models/gpt-6-luna
và https://docs.zaloplatforms.com/docs/OA/nhom-chat-gmf/tin-nhan/text_message
