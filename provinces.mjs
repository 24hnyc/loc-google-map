// Nghị quyết 202/2025/QH15, sắp xếp đơn vị hành chính cấp tỉnh.
export const provinces = [
  'An Giang','Bắc Ninh','Cà Mau','Cần Thơ','Cao Bằng','Đà Nẵng','Đắk Lắk','Điện Biên',
  'Đồng Nai','Đồng Tháp','Gia Lai','Hà Nội','Hà Tĩnh','Hải Phòng','Huế','Hưng Yên',
  'Khánh Hòa','Lai Châu','Lâm Đồng','Lạng Sơn','Lào Cai','Nghệ An','Ninh Bình','Phú Thọ',
  'Quảng Ngãi','Quảng Ninh','Quảng Trị','Sơn La','Tây Ninh','Thái Nguyên','Thanh Hóa',
  'TP. Hồ Chí Minh','Tuyên Quang','Vĩnh Long'
].sort((a,b)=>a.localeCompare(b,'vi'));

const former = {
  'An Giang':['Kiên Giang'], 'Bắc Ninh':['Bắc Giang'], 'Cà Mau':['Bạc Liêu'],
  'Cần Thơ':['Hậu Giang','Sóc Trăng'], 'Đà Nẵng':['Quảng Nam'], 'Đắk Lắk':['Phú Yên'],
  'Đồng Nai':['Bình Phước'], 'Đồng Tháp':['Tiền Giang'], 'Gia Lai':['Bình Định'],
  'Hải Phòng':['Hải Dương'], 'Huế':['Thừa Thiên Huế','Thừa Thiên - Huế'],
  'Hưng Yên':['Thái Bình'], 'Khánh Hòa':['Ninh Thuận'], 'Lâm Đồng':['Bình Thuận','Đắk Nông'],
  'Lào Cai':['Yên Bái'], 'Ninh Bình':['Hà Nam','Nam Định'], 'Phú Thọ':['Hòa Bình','Vĩnh Phúc'],
  'Quảng Ngãi':['Kon Tum'], 'Quảng Trị':['Quảng Bình'], 'Tây Ninh':['Long An'],
  'Thái Nguyên':['Bắc Kạn'], 'TP. Hồ Chí Minh':['Hồ Chí Minh','TP HCM','TP.HCM','HCM','Bình Dương','Bà Rịa - Vũng Tàu','Bà Rịa Vũng Tàu'],
  'Tuyên Quang':['Hà Giang'], 'Vĩnh Long':['Bến Tre','Trà Vinh']
};
export function matchProvince(value, normalize) {
  const key = normalize(value).replace(/^(tinh|thanh pho) /,'');
  return provinces.find(province=>[province,...(former[province] || [])].some(name=>normalize(name)===key));
}
