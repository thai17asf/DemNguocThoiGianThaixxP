// config.js — cấu hình dùng chung cho index.html và admin.html (chạy tĩnh trên GitHub Pages)
// API_URL: link Web app /exec của Google Apps Script (Code.gs đã deploy).
// ADMIN_KEY: mật khẩu quản trị, phải trùng ADMIN_KEY trong Code.gs.
// SHOP: thông tin gian hàng Roblox (/RedZyo). Ảnh avatar/icon chỉ là ảnh dự phòng —
//       web tự làm mới qua Roblox mỗi 12 giờ, hỏng mạng vẫn hiện ảnh này.
window.APP_CONFIG = {
  API_URL: "https://script.google.com/macros/s/AKfycbz0XfQkGnHpKgYBMn5ZxkZZbA1Jntx-6nZUNdV0EvG6GNBcGpqySTg7Oo8WyCslgaHK/exec",
  ADMIN_KEY: "doimatkhau",
  SHOP: {
    brand: "/RedZyo",
    tagline: "ROBLOX CLOTHING",
    catalogUrl: "https://www.roblox.com/catalog?Category=1&CreatorName=%2FRedZyo&CreatorType=Group",
    groupUrl: "https://www.roblox.com/share/g/755606868",
    profileUrl: "https://www.roblox.com/users/663080719/profile",
    userId: "663080719",
    groupId: "755606868",
    displayName: "thaixxp",
    username: "@RedZyo_VN",
    avatarUrl: "https://tr.rbxcdn.com/30DAY-Avatar-DA9DEDCB93D0D2B1B8D6A7900C58746C-Png/420/420/Avatar/Png/isCircular",
    groupIconUrl: "https://tr.rbxcdn.com/180DAY-2e0aa6f36e9137e906f862971fbae5ec/150/150/Image/Png/noFilter"
  }
};
