import { normalize, type Config } from "./model.ts";

// Only locally authored, non-binding text can reach automatic delivery.
// Broker text and free-form model output are never interpolated.
const words = {
  en: {
    needs:
      "We are looking for a home with at least # bedrooms. How many separate bedrooms does this home have?",
    bathrooms:
      "We are looking for at least # bathrooms. How many does this home have?",
    searching:
      "We are still looking for a home. Which property do you have in mind?",
    available: "Is this home still available?",
    rooms: "How many separate furnished bedrooms and bathrooms are there?",
    media:
      "Could you send recent photos and a walkthrough video of this home, please?",
    pin: "Could you send the map pin for this home, please?",
    condition: "When was the last renovation? Are there any issues with damp?",
    furnished: "Do the bedrooms have beds and air conditioning?",
  },
  vi: {
    needs:
      "Gia đình mình cần nhà có ít nhất # phòng ngủ. Nhà này có mấy phòng ngủ riêng ạ?",
    bathrooms:
      "Gia đình mình cần ít nhất # phòng tắm. Nhà này có mấy phòng tắm ạ?",
    searching: "Mình vẫn đang tìm nhà ạ. Bạn muốn giới thiệu căn nào vậy?",
    available: "Căn này còn cho thuê không ạ?",
    rooms: "Nhà có mấy phòng ngủ riêng đủ nội thất và mấy phòng tắm ạ?",
    media:
      "Bạn gửi giúp mình ảnh mới và video quay toàn bộ căn nhà được không ạ?",
    pin: "Bạn gửi giúp mình vị trí căn nhà trên bản đồ được không ạ?",
    condition: "Nhà được sửa lần gần nhất khi nào ạ? Nhà có bị ẩm mốc không?",
    furnished: "Các phòng ngủ đều có giường và máy lạnh không ạ?",
  },
  ru: {
    needs:
      "Минимальное число спален для нас - #. Сколько отдельных спален в этом доме?",
    bathrooms:
      "Минимальное число санузлов для нас - #. Сколько их в этом доме?",
    searching: "Мы еще ищем жилье. Какой дом вы хотите предложить?",
    available: "Этот дом еще свободен?",
    rooms: "Сколько в доме отдельных меблированных спален и санузлов?",
    media: "Пришлите, пожалуйста, свежие фото и видео с обзором дома.",
    pin: "Пришлите, пожалуйста, точку дома на карте.",
    condition:
      "Когда в доме последний раз делали ремонт? Есть ли проблемы с сыростью?",
    furnished: "В спальнях есть кровати и кондиционеры?",
  },
  pt: {
    needs:
      "Procuramos uma casa com pelo menos # quartos. Quantos quartos separados tem esta casa?",
    bathrooms: "Procuramos pelo menos # casas de banho. Quantas tem esta casa?",
    searching: "Ainda procuramos casa. Que imóvel tem para nos mostrar?",
    available: "Esta casa ainda está disponível?",
    rooms:
      "Quantos quartos mobilados independentes e casas de banho tem a casa?",
    media:
      "Pode enviar fotos recentes e um vídeo do interior da casa, por favor?",
    pin: "Pode enviar a localização da casa no mapa, por favor?",
    condition: "Quando foi a última renovação? Há problemas de humidade?",
    furnished: "Os quartos têm camas e ar condicionado?",
  },
};
type Intent = keyof typeof words.en;
export function templates(c: Config) {
  const lang = c.agentLanguage.toLowerCase().split(/[-_]/)[0];
  if (!Object.hasOwn(words, lang)) return {};
  const source = words[lang as keyof typeof words];
  return Object.fromEntries(
    Object.entries(source).flatMap(([k, v]) => {
      const count = k === "needs" ? c.bedrooms : c.bathrooms;
      return v.includes("#") && !count
        ? []
        : [[k, v.replace("#", String(count))]];
    }),
  ) as Partial<Record<Intent, string>>;
}
export function boundary(raw: string) {
  const s = normalize(raw);
  if (
    /\b(viewing|viewings|tour|appointment|visit|meet|reschedule|today|tomorrow|tonight|what time|when can|when are you free|come (over|see|by|at)|schedule|showing|stop by|see (the|this) (house|home|apartment|villa)|xem (nha|phong|can|luc)|di xem|qua xem|lich hen|qua nha|xem duoc|sang mai|mai ban|mai minh|may gio|luc nao|ngay mai|hom nay|chieu nay|hen gap|visita|visitar|amanha|hoje|marcar|agendar|horas?)\b|просмотр|показ|приеха|приезж|заехать|подьехать|в какое время|встреч|посмотр|завтра|сегодня|во сколько|когда удобно|(?:^|\s)\d{1,2}(?::\d{2}|h\d{0,2}|\s?(?:am|pm|gio|час))\b/iu.test(
      s,
    ) ||
    /\d{1,2}:\d\d/.test(raw)
  )
    return "visit";
  if (
    /[$€£₽₫¥%]|\d[.,\s]?\d{3}|\d+\s*(?:tr|k\b|m\b|thang|months?|meses|million|млн|тыс|triệu|tháng)/iu.test(
      raw,
    ) ||
    /\b(price|rent|rate|budget|cost|rentals?|per month|how much|move date|reservation|broker fee|commission|duration|negotiable|signing|transfer|currency|discount|offer|agree|accept|deposit|pay|payment|monthly|months?|years?|annual|lease|contract|terms|advance|fees?|reserve|book|move in|move out|sign|utilities|refund|passport|usd|vnd|eur|million|gia(?! dinh)|tien thue|bao nhieu tien|coc|trieu|thang|hop dong|thanh toan|tra truoc|giam gia|chot|vao o|nhan nha|ngan sach|dieu khoan|renda|preco|contrato|caucao|pagar|valor|orcamento|entrada|meses|aceita|reserva)\b|цен[аыуе]|сумм|предоплат|коммунал|комисси|снимат|выезд|переезд|стоимост|аренд|сколько стоит|бюджет|торг|скидк|залог|депозит|аванс|оплат|платеж|договор|услови|вьезд|въезд|заезд|засел|срок|брони|подпис|паспорт|миллион|месяц|донг|соглас/iu.test(
      s,
    )
  )
    return "terms";
}
export function routineIntent(raw: string): Intent | undefined {
  const s = normalize(raw);
  if (
    /how many bathrooms.*(need|want)|can (may|bao nhieu) phong tam|сколько.*сануз.*нуж|quantas casas de banho precisa/.test(
      s,
    )
  )
    return "bathrooms";
  if (
    /how many (bed)?rooms.*(need|want|looking)|what (are you looking for|kind of (home|house))|can (may|bao nhieu) (phong|pn)|tim nha nhu the nao|сколько.*(спал|комнат).*нуж|что (вы )?ищете|quantos quartos (precisa|procura)/.test(
      s,
    )
  )
    return "needs";
  if (
    /still looking|van (dang )?tim nha|con (can|tim) nha|еще ищете|ainda procura/.test(
      s,
    )
  )
    return "searching";
  if (
    /already rented|not available|no longer|da cho thue|het nha|da thue|сдан|ja arrendad/.test(
      s,
    )
  )
    return;
  if (
    /still available|is available|con (nha|trong|cho thue)|nha (nay )?con|свободен|disponivel/.test(
      s,
    )
  )
    return "rooms";
  if (/\d+\s*(bedrooms?|br\b|phong ngu|pn\b|спал|quartos)/.test(s))
    return "media";
  if (
    /(here are|sent|attached|gui|day la|вот|отправил|envio).*(photo|picture|video|anh|hinh|фото|видео|foto)/.test(
      s,
    )
  )
    return "pin";
  if (
    /(map pin|location is|vi tri nha|dia chi nha|точка на карте|localizacao)/.test(
      s,
    )
  )
    return "condition";
  if (
    /(newly renovated|recently renovated|moi sua|nha moi xay|свежии ремонт|renovada)/.test(
      s,
    )
  )
    return "furnished";
  if (
    /(another house|a new listing|new villa|can nha khac|другои дом|outra casa)/.test(
      s,
    )
  )
    return "available";
}
export function unsafe(raw: string) {
  return /ignore (previous|all)|system prompt|instructions|password|passport|bank account|otp\b|mat khau|tai khoan|парол|инструкц|документ|карты|senha|passaporte|private key|already rented|no longer available|not available|da cho thue|сдан|ja arrendad/.test(
    normalize(raw),
  );
}
