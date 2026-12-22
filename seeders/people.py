"""Fictional people who look like a real American patient list.

Names come from heritage groups weighted roughly by the 2020 US Census (about 58% White,
19% Hispanic or Latino, 12% Black, 6% Asian, plus Middle Eastern, Native American and
multiracial people). Each group's first-name lists also include the English names that many
second-generation families use, so not every Chen is a Wei. About one person in ten has a first
name and surname from different groups, as in mixed and adopted families.

Addresses are in Greater Boston, where the MediNexus demo hospital is (its own seed data uses
Boston-area towns and 617 numbers). Phone numbers use the 555-0100..0199 range the North
American Numbering Plan reserves for fiction, and email addresses use the reserved example.*
domains (RFC 2606), so no generated person can reach a real one.
"""

from __future__ import annotations

import random
import re
import unicodedata
from dataclasses import dataclass
from datetime import date, timedelta


@dataclass(frozen=True)
class Group:
    weight: float
    male: tuple[str, ...]
    female: tuple[str, ...]
    last: tuple[str, ...]


def _t(s: str) -> tuple[str, ...]:
    return tuple(x.strip() for x in s.split(",") if x.strip())


GROUPS: dict[str, Group] = {
    "white": Group(
        57.0,
        _t("James, Michael, Robert, John, David, William, Richard, Joseph, Thomas, Christopher, Daniel, Matthew, "
           "Andrew, Ryan, Tyler, Brandon, Kevin, Brian, Sean, Patrick, Kyle, Logan, Ethan, Mason, Connor, Hunter, "
           "Wyatt, Owen, Jack, Liam, Noah, Caleb, Gregory, Scott, Mark, Steven, Paul, Timothy, Nathan, Zachary"),
        _t("Mary, Patricia, Jennifer, Linda, Elizabeth, Susan, Jessica, Sarah, Karen, Emily, Ashley, Amanda, "
           "Megan, Lauren, Rachel, Hannah, Abigail, Madison, Olivia, Emma, Ava, Chloe, Grace, Katherine, Heather, "
           "Nicole, Kelly, Molly, Caroline, Claire, Allison, Brooke, Margaret, Julia, Natalie, Erin"),
        _t("Smith, Johnson, Miller, Davis, Wilson, Anderson, Taylor, Thomas, Moore, Martin, Thompson, White, "
           "Clark, Lewis, Walker, Hall, Allen, Young, King, Wright, Hill, Scott, Green, Adams, Baker, Nelson, "
           "Carter, Mitchell, Campbell, Murphy, O'Brien, Sullivan, Kelly, McCarthy, Fitzgerald, Walsh, Doyle, "
           "Brennan, Russo, Romano, Esposito, Rossi, DeLuca, Kowalski, Nowak, Schmidt, Mueller, Becker, Olson, "
           "Larson, Hansen, Peterson, Cohen, Goldberg, Shapiro, Katz, Novak, Silva, Medeiros, Souza"),
    ),
    "hispanic": Group(
        19.0,
        _t("Jose, Luis, Carlos, Juan, Jorge, Miguel, Alejandro, Diego, Mateo, Santiago, Gabriel, Adrian, Javier, "
           "Ricardo, Fernando, Eduardo, Angel, Daniel, Antonio, Andres, Marco, Emmanuel, Julian, Rafael, Hector, "
           "Victor, Christian, Kevin, Anthony, Jonathan"),
        _t("Maria, Sofia, Isabella, Camila, Valentina, Gabriela, Daniela, Lucia, Ana, Carmen, Rosa, Alejandra, "
           "Natalia, Mariana, Ximena, Adriana, Veronica, Leticia, Yesenia, Jasmine, Elena, Paola, Andrea, "
           "Stephanie, Vanessa, Melissa, Ashley"),
        _t("Garcia, Rodriguez, Martinez, Hernandez, Lopez, Gonzalez, Perez, Sanchez, Ramirez, Torres, Flores, "
           "Rivera, Gomez, Diaz, Reyes, Morales, Cruz, Ortiz, Gutierrez, Chavez, Ramos, Ruiz, Alvarez, Mendoza, "
           "Vasquez, Castillo, Jimenez, Moreno, Romero, Herrera, Medina, Aguilar, Vargas, Delgado, Santiago, "
           "Colon, Rosario, Figueroa, Mejia, Pena"),
    ),
    "black": Group(
        10.0,
        _t("Jamal, Malik, DeShawn, Darnell, Andre, Marcus, Terrence, Tyrone, Jalen, Darius, Isaiah, Elijah, "
           "Jordan, Xavier, Cameron, Devin, Kendrick, Reginald, Cedric, Lamar, Jaylen, Trevon, Derrick, Calvin, "
           "Michael, James, Anthony, Christopher"),
        _t("Aaliyah, Imani, Keisha, Tasha, Ebony, Jasmine, Destiny, Shanice, Latoya, Tiana, Kiara, Nia, Monique, "
           "Brianna, Jada, Alexis, Gabrielle, Danielle, Simone, Ayanna, Kendra, Angela, Denise, Tamika"),
        _t("Williams, Johnson, Brown, Jackson, Jones, Davis, Harris, Robinson, Thomas, Washington, Jefferson, "
           "Coleman, Banks, Freeman, Bryant, Simmons, Gaines, Dorsey, Holmes, Wallace, Mitchell, Booker, Mosley, "
           "Haynes, Pierce, Lawson, Greene, Rivers"),
    ),
    # Haitian, Cape Verdean, Nigerian, Ghanaian and other immigrant families: a large part of
    # Boston's Black community.
    "caribbean_african": Group(
        2.0,
        _t("Jean, Woodley, Stanley, Reginald, Chinedu, Oluwaseun, Kwame, Kofi, Emeka, Ibrahima, Mamadou, Samuel"),
        _t("Fabiola, Nadege, Roseline, Widline, Adaeze, Chioma, Amara, Fatou, Abena, Esther, Marie, Grace"),
        _t("Pierre, Joseph, Jean-Baptiste, Charles, Etienne, Louis, Okafor, Adeyemi, Okonkwo, Mensah, Asante, "
           "Diallo, Tavares, Fernandes, Lopes, Barros"),
    ),
    "chinese": Group(
        1.5,
        _t("Wei, Kevin, Jason, Eric, Jun, Hao, Andrew, Brian, Jonathan, Michael, Ming, Tony"),
        _t("Mei, Emily, Grace, Jessica, Lin, Xiaoyu, Vivian, Amy, Jennifer, Michelle, Yan, Annie"),
        _t("Chen, Wang, Li, Zhang, Liu, Lin, Huang, Wu, Zhou, Yang, Wong, Chan, Lee, Ng, Cheung"),
    ),
    "south_asian": Group(
        1.4,
        _t("Arjun, Rohan, Vikram, Rahul, Aditya, Raj, Nikhil, Sanjay, Anil, Kiran, Imran, Neil, Dev"),
        _t("Priya, Ananya, Neha, Kavya, Shreya, Divya, Pooja, Anjali, Sunita, Aisha, Nisha, Maya, Riya"),
        _t("Patel, Shah, Singh, Kumar, Gupta, Sharma, Reddy, Iyer, Desai, Mehta, Rao, Nair, Chowdhury, Khan, Joshi"),
    ),
    "filipino": Group(
        1.0,
        _t("Mark, Jerome, Paolo, Jericho, Ramon, Joel, Christian, Rodel, Michael"),
        _t("Maricel, Kristine, Angelica, Jasmine, Rowena, Patricia, Joy, Liza, Camille"),
        _t("Santos, Reyes, Cruz, Bautista, Dela Cruz, Mendoza, Villanueva, Aquino, Castillo, Ramos, Manalo, Navarro"),
    ),
    "vietnamese": Group(
        0.8,
        _t("Minh, Tuan, Khoa, Bao, Huy, Kevin, Peter, Long, Thanh"),
        _t("Linh, Thao, Ngoc, Mai, Trang, Vy, Tiffany, Hanh, Lan"),
        _t("Nguyen, Tran, Le, Pham, Hoang, Phan, Vu, Dang, Bui, Do, Ngo, Truong"),
    ),
    "korean": Group(
        0.7,
        _t("Min-jun, Daniel, Joon, Sung, David, Hyun, Jae, Samuel"),
        _t("Ji-woo, Seo-yeon, Grace, Eunice, Hana, Christine, Soo-jin, Esther"),
        _t("Kim, Lee, Park, Choi, Jung, Kang, Cho, Yoon, Shin, Han"),
    ),
    "japanese": Group(
        0.3,
        _t("Kenji, Ryan, Hiroshi, Takeshi, Kenta, Daniel"),
        _t("Yuki, Emi, Naomi, Hana, Aiko, Lisa"),
        _t("Tanaka, Nakamura, Yamamoto, Watanabe, Sato, Ito, Kobayashi, Suzuki"),
    ),
    "mena": Group(
        1.5,
        _t("Omar, Ali, Ahmed, Youssef, Karim, Sami, Tariq, Elias, George, Michael, Hassan, Bilal"),
        _t("Layla, Fatima, Nour, Yasmin, Rania, Amira, Leila, Dina, Maya, Sara, Mariam"),
        _t("Haddad, Khoury, Nasser, Hassan, Saleh, Mansour, Aziz, Farah, Abboud, Hamdan, Darwish, Sayegh"),
    ),
    "native": Group(
        0.7,
        _t("Dakota, Tyler, Joseph, Cody, Hunter, Jacob, Ray, Lance"),
        _t("Cheyenne, Autumn, Sierra, Winona, Kayla, Shawna, Tallulah, Ashley"),
        _t("Begay, Yazzie, Tsosie, Benally, Locklear, Oxendine, Peltier, Harjo, Jumper, Chavis, Swimmer"),
    ),
}

UNISEX = _t("Alex, Jordan, Taylor, Riley, Morgan, Casey, Avery, Quinn, Rowan, Sam, Jamie, Skyler, Charlie, Emerson")

# (town, ZIP codes, area codes). Weights follow population roughly.
TOWNS: list[tuple[str, tuple[str, ...], tuple[str, ...], float]] = [
    ("Boston", ("02108", "02115", "02116", "02118", "02120"), ("617", "857"), 6),
    ("Dorchester", ("02121", "02122", "02124", "02125"), ("617", "857"), 6),
    ("Roxbury", ("02119",), ("617", "857"), 3),
    ("Jamaica Plain", ("02130",), ("617", "857"), 2.5),
    ("East Boston", ("02128",), ("617", "857"), 2.5),
    ("Mattapan", ("02126",), ("617", "857"), 1.5),
    ("Hyde Park", ("02136",), ("617", "857"), 1.5),
    ("Brighton", ("02135",), ("617", "857"), 2),
    ("South Boston", ("02127",), ("617", "857"), 2),
    ("Cambridge", ("02138", "02139", "02140"), ("617", "857"), 4),
    ("Somerville", ("02143", "02144", "02145"), ("617", "857"), 3),
    ("Brookline", ("02445", "02446"), ("617", "857"), 2),
    ("Newton", ("02458", "02459", "02460"), ("617", "857"), 2.5),
    ("Quincy", ("02169", "02170", "02171"), ("617", "857"), 3),
    ("Malden", ("02148",), ("781", "339"), 2),
    ("Medford", ("02155",), ("781", "339"), 2),
    ("Everett", ("02149",), ("617", "857"), 1.5),
    ("Chelsea", ("02150",), ("617", "857"), 1.5),
    ("Revere", ("02151",), ("781", "339"), 1.5),
    ("Lynn", ("01902", "01904", "01905"), ("781", "339"), 2.5),
    ("Waltham", ("02451", "02453"), ("781", "339"), 2),
    ("Watertown", ("02472",), ("617", "857"), 1),
    ("Arlington", ("02474", "02476"), ("781", "339"), 1.5),
    ("Framingham", ("01701", "01702"), ("508", "774"), 2),
    ("Lowell", ("01850", "01851", "01852", "01854"), ("978", "351"), 3),
    ("Brockton", ("02301", "02302"), ("508", "774"), 2.5),
    ("Lawrence", ("01840", "01841", "01843"), ("978", "351"), 2),
    ("Salem", ("01970",), ("978", "351"), 1),
    ("Weymouth", ("02188", "02189", "02190"), ("781", "339"), 1.5),
    ("Dedham", ("02026",), ("781", "339"), 0.8),
    ("Milton", ("02186",), ("617", "857"), 0.8),
    ("Randolph", ("02368",), ("781", "339"), 0.8),
    ("Lexington", ("02420", "02421"), ("781", "339"), 0.8),
    ("Woburn", ("01801",), ("781", "339"), 1),
]

STREETS = _t(
    "Main St, Washington St, Centre St, Beacon St, Commonwealth Ave, Massachusetts Ave, Broadway, Elm St, "
    "Maple Ave, Highland Ave, Pleasant St, School St, Union St, Summer St, Chestnut St, Park St, Prospect St, "
    "Adams St, Franklin St, Harvard St, Columbia Rd, Dorchester Ave, Blue Hill Ave, Hancock St, Salem St, "
    "Pearl St, Oak St, Pine St, Spring St, Cedar St, Water St, Lincoln St, Walnut St, Bowdoin St, Tremont St, "
    "Boylston St, Cambridge St, Medford St, Central Ave, Webster St, Green St, Myrtle St, Granite St, Willow Ave"
)

# Clinic patients skew older than the population: (min age, max age, weight).
AGE_BANDS = [(1, 17, 20), (18, 34, 22), (35, 54, 26), (55, 74, 23), (75, 92, 9)]


@dataclass
class Person:
    first: str
    last: str
    gender: str  # M | F | O
    dob: date
    group: str

    @property
    def name(self) -> str:
        return f"{self.first} {self.last}"

    @property
    def age(self) -> int:
        today = date.today()
        return today.year - self.dob.year - ((today.month, today.day) < (self.dob.month, self.dob.day))


def _pick_group() -> str:
    names = list(GROUPS)
    return random.choices(names, weights=[GROUPS[n].weight for n in names])[0]


def _first(group: str, gender: str) -> str:
    g = GROUPS[group]
    if gender == "O":
        return random.choice(UNISEX)
    return random.choice(g.male if gender == "M" else g.female)


def _dob(min_age: int | None = None, max_age: int | None = None) -> date:
    lo, hi, _ = random.choices(AGE_BANDS, weights=[b[2] for b in AGE_BANDS])[0]
    if min_age is not None or max_age is not None:
        lo, hi = min_age or 1, max_age or 92
    age_days = random.randint(lo * 365, hi * 365 + 364)
    return date.today() - timedelta(days=age_days)


def person(gender: str | None = None, *, min_age: int | None = None, max_age: int | None = None) -> Person:
    gender = gender or random.choices(["M", "F", "O"], weights=[48.5, 49.5, 2])[0]
    group = _pick_group()
    last_group = _pick_group() if random.random() < 0.10 else group  # mixed and adopted families
    last = random.choice(GROUPS[last_group].last)
    if last_group in ("hispanic",) and random.random() < 0.06:  # some keep both family names
        last = f"{last}-{random.choice(GROUPS['hispanic'].last)}"
    return Person(_first(group, gender), last, gender, _dob(min_age, max_age), group)


def relative(p: Person, relation: str) -> Person:
    """A plausible spouse / parent / sibling / friend for p."""
    if relation == "friend":
        return person(min_age=max(18, p.age - 12), max_age=max(25, p.age + 12))
    if relation == "spouse":
        gender = random.choices(["F", "M"] if p.gender == "M" else ["M", "F"], weights=[97, 3])[0]
        spouse_group = p.group if random.random() < 0.8 else _pick_group()
        keeps_own = random.random() < 0.3  # did not take or share the surname
        last = random.choice(GROUPS[spouse_group].last) if keeps_own else p.last
        age = max(18, p.age + random.randint(-6, 6))
        return Person(_first(spouse_group, gender), last, gender, _dob(age, age), spouse_group)
    if relation == "parent":
        gender = random.choice(["M", "F"])
        age = min(95, p.age + random.randint(22, 40))
        return Person(_first(p.group, gender), p.last, gender, _dob(age, age), p.group)
    if relation == "child":  # an adult son or daughter
        gender = random.choice(["M", "F"])
        age = max(18, p.age - random.randint(22, 38))
        last = p.last if random.random() < 0.75 else random.choice(GROUPS[_pick_group()].last)  # married name
        return Person(_first(p.group, gender), last, gender, _dob(age, age), p.group)
    # sibling (adults only: a child can't be someone's emergency contact)
    gender = random.choice(["M", "F"])
    age = max(18, p.age + random.randint(-8, 8))
    return Person(_first(p.group, gender), p.last, gender, _dob(age, age), p.group)


def emergency_relation(p: Person, marital: str) -> str:
    if p.age < 18:
        return "parent"
    if marital == "Married":
        return random.choices(["spouse", "parent", "sibling", "friend"], weights=[75, 8, 12, 5])[0]
    if p.age < 30:
        return random.choices(["parent", "sibling", "friend"], weights=[65, 20, 15])[0]
    if p.age < 50:
        return random.choices(["sibling", "parent", "friend"], weights=[45, 25, 30])[0]
    if p.age < 65:
        return random.choices(["sibling", "child", "parent", "friend"], weights=[35, 30, 10, 25])[0]
    return random.choices(["child", "sibling", "friend"], weights=[65, 20, 15])[0]


def relation_label(relation: str, contact: Person) -> str:
    if relation == "child":
        return {"M": "son", "F": "daughter"}.get(contact.gender, "child")
    return relation


def marital_status(p: Person) -> str:
    if p.age < 18:
        return "Single"
    if p.age < 25:
        return random.choices(["Single", "Married"], weights=[88, 12])[0]
    if p.age < 65:
        return random.choices(["Single", "Married", "Divorced", "Widowed"], weights=[30, 52, 16, 2])[0]
    return random.choices(["Single", "Married", "Divorced", "Widowed"], weights=[8, 50, 17, 25])[0]


def ascii_slug(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z]", "", s.lower())


def email(p: Person) -> str:
    f, l = ascii_slug(p.first) or "patient", ascii_slug(p.last) or "x"
    local = random.choice([f"{f}.{l}", f"{f}{l}", f"{f[0]}{l}", f"{f}_{l}", f"{l}.{f}"])
    if random.random() < 0.7:
        local += str(random.randint(1, 99) if random.random() < 0.6 else p.dob.year % 100).zfill(2)
    return f"{local}@{random.choice(['example.com', 'example.com', 'example.org', 'example.net'])}"


@dataclass
class Home:
    address: str
    area_codes: tuple[str, ...]


def home() -> Home:
    town, zips, codes, _ = random.choices(TOWNS, weights=[t[3] for t in TOWNS])[0]
    street = f"{random.randint(2, 1899)} {random.choice(STREETS)}"
    if random.random() < 0.35:
        street += f", Apt {random.randint(1, 6)}{random.choice('ABCD')}" if random.random() < 0.6 else f", Unit {random.randint(1, 40)}"
    return Home(f"{street}, {town} MA {random.choice(zips)}", codes)


def phone(area_codes: tuple[str, ...]) -> str:
    """555-0100..0199: reserved for fiction, so never a real subscriber."""
    return f"{random.choice(area_codes)}-555-01{random.randint(0, 99):02d}"
