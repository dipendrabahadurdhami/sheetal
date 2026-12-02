// The sister brands of Sheetal Group: name, one-line tag, logo and a short general bio for each brand's landing page (pages/Brand.jsx).
// Sheetal Technologies has its own full page at /technology.

export const BRAND_DATA = [
  { slug: "queens-by-sheetal", name: "Queens by Sheetal", tag: "Salon & beauty", img: "/about/brands/queen.png",
    bio: ["Queens by Sheetal is the salon and beauty brand of Sheetal Group.", "It brings the same care, clean service and honest dealing that the group is known for to salon and beauty services."] },
  { slug: "technologies", name: "Sheetal Technologies", tag: "Digital & IT solutions", img: "/about/brands/technology.png", to: "/technology",
    bio: ["Sheetal Technologies builds business software for real estate, hotels and property businesses in Nepal."] },
  { slug: "sheetal-sanshee-agro-farm", name: "Sheetal Sanshee Agro Farm", tag: "Sustainable farming", img: "/about/brands/farm.png",
    bio: ["Sheetal Sanshee Agro Farm is the farming brand of Sheetal Group.", "It is focused on sustainable farming: growing responsibly, caring for the land and building long-term value from it."] },
  { slug: "sheetal-sanshee-multipurpose", name: "Sheetal Sanshee Multipurpose", tag: "Diversified services", img: "/about/brands/multi.png",
    bio: ["Sheetal Sanshee Multipurpose is the group's brand for diversified services.", "It brings several kinds of business activity together under one trusted name."] },
  { slug: "sheemai-holdings", name: "Sheemai Holdings", tag: "Investment & holdings", img: "/about/brands/holdings.png",
    bio: ["Sheemai Holdings is the investment and holding brand of Sheetal Group.", "It holds and backs the group's long-term projects, with the aim of building lasting value across Nepal."] },
  { slug: "munal-mayur-resort", name: "Munal & Mayur Resort", tag: "Eco resort · Chitwan", img: "/about/brands/munal.png",
    bio: ["Munal & Mayur Resort is an eco resort in Chitwan, opened in 2019.", "It links investment to Nepal's tourism growth and is part of how Sheetal Group builds destinations."] },
];

export const brandLink = (b) => b.to || `/brands/${b.slug}`;
