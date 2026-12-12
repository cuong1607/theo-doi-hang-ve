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
lần gọi (định tuyến và tổng hợp). Báo cáo cơ bản được nhận diện bằng quy tắc
và trình bày theo mẫu: không tạo provider, không gọi OpenAI, không trừ hạn mức
model. Bao gồm hàng đã về/còn thiếu, công nợ, hóa đơn còn nợ, thanh toán,
tổng quan/doanh số/top sản phẩm/quảng cáo Shopee và định nghĩa chỉ số có sẵn.
Yêu cầu phân tích, so sánh, nguyên nhân hoặc câu hỏi/bộ lọc chưa hiểu chắc mới
gọi model. Tên NCC/shop lạ không bị bỏ qua để trả nhầm báo cáo toàn bộ.
Nhóm vẫn dùng /ai để gọi bot; tiền tố này không ép gọi GPT.
Gói ChatGPT không thay cho thanh toán API.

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

Server kiểm tra mỗi lượt hỏi: OA quản lý đúng một nhóm đang enabled và ID
webhook khớp nhóm đó. Không gọi API danh sách thành viên. Theo yêu cầu chủ hệ
thống ngày 12/12/2026, quyền báo cáo trong nhóm dựa trên tài khoản người gửi
trong webhook đã xác minh chữ ký, giống chat riêng: liên kết hoạt động, quyền
vai trò và quyền shop. Không tự nâng vai trò hay cấp thêm shop.

Câu trả lời có dữ liệu nội bộ sẽ hiển thị cho mọi thành viên nhóm. Người chưa
liên kết nhận: “Bạn chưa có trong hệ thống, hãy nhờ anh Cường thêm bạn vào nhé.”
Họ không được đọc dữ liệu hoặc gọi GPT; nội dung câu hỏi không được lưu.
Chat riêng giới hạn tần suất thông báo; trong nhóm trả thông báo khi có /ai
hoặc nhắc OA. Tài khoản bị khóa vẫn bị từ chối.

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
