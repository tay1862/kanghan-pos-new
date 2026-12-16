import { memo } from 'react';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';

const gold = '#FFC36A';
const night = '#093D36';

function Petals() {
  return (
    <G fill={gold}>
      {[0, 90, 180, 270].map((angle) => (
        <Path key={angle} transform={`rotate(${angle} 20 20)`} d="M19.3 19C9 20 5 12 7 3.5Q21 3 19.3 19" />
      ))}
      <Circle cx={20} cy={20} r={2.1} />
    </G>
  );
}
export function Mark({ size = 32 }: { size?: number }) {
  return (
    <Svg viewBox="0 0 40 40" width={size} height={size}>
      <Petals />
    </Svg>
  );
}

function Lantern({ x, y, size = 1 }: { x: number; y: number; size?: number }) {
  return (
    <G transform={`translate(${x} ${y}) scale(${size})`}>
      <Path d="M0 0V42" stroke="#823c25" strokeWidth="2" />
      <Circle cx="0" cy="21" r="33" fill="url(#light)" />
      <Rect x="-6" y="6" width="12" height="30" rx="3" fill="#a84d21" />
      <Ellipse cx="0" cy="21" rx="11" ry="12.5" fill="#f78738" />
      <Ellipse cx="0" cy="21" rx="7" ry="12" fill="#ffb144" />
      <Ellipse cx="0" cy="21" rx="3" ry="12" fill="#ffde80" />
      <Path d="M-10 17H10M-10 25H10" stroke="#ffe798" strokeWidth="1.5" />
      <Path d="M0 36L-2 46H2Z" fill="#ff9f36" />
    </G>
  );
}

function Leaves({ at, color }: { at: string; color: string }) {
  return (
    <G transform={at} fill={color}>
      <Path d="M0 0Q-18 -42 -39 -43C-39 -18 -23 -9 0 0M0 0Q-25 -22 -55 -15C-39 -2 -20 2 0 0M0 0Q-21 -47 -4 -68C13 -51 5 -18 0 0M0 0Q6 -41 31 -51C34 -26 15 -9 0 0M0 0Q28 -33 53 -19Q35 -4 0 0" />
    </G>
  );
}
function Palm({ at, color }: { at: string; color: string }) {
  return (
    <G transform={at} fill={color}>
      <Path d="M-40 197Q-5 106 -3 0H3Q0 130 -22 197Z" />
      <Path d="M0 0Q-49 -26 -80 8L-51 0L-56 6L-37 1L-40 6Q-13 -2 0 4M0 0Q-80 -4 -79 75L-61 48L-65 62L-51 37L-54 49L-34 23L-40 38Q-23 13 0 5M0 0Q-50 -66 -103 -28L-73 -33L-85 -26L-53 -29L-65 -24Q-31 -24 0 5M0 0Q-21 -62 -63 -77Q-38 -76 -17 -51L-20 -60Q4 -30 4 0M0 0Q8 -61 76 -53Q48 -48 35 -31L37 -40L22 -20L23 -29L5 4M0 0Q51 -36 98 16L60 2L70 12L45 2L51 9Q25 0 0 6M0 0Q74 6 59 65L48 34L49 46L33 23L37 35L21 16L26 28Z" />
    </G>
  );
}
function Pavilion() {
  return (
    <G>
      {/* Timber deck, back wall and open windows. */}
      <Path
        fill="#113d33"
        d="M269 303H689V314H269ZM292 313H304V338H292ZM337 311H348V339H337ZM397 310H410V336H397ZM587 310H604V345H587Z"
      />
      <Path fill="#a75c2c" d="M301 284H670L702 308H245Z" />
      <Path fill="#efb358" d="M280 292H653V297H269ZM246 305H703V310H246Z" />
      <Path fill="#532e23" d="M339 177H616V291H339Z" />
      <Path fill="url(#window)" d="M353 193H593V278H353Z" />
      <Path fill="#fbd27b" d="M360 213H415V254H360ZM426 213H489V254H426ZM510 213H578V254H510Z" />
      <Path
        d="M372 210V253M399 210V254M442 210V254M470 210V254M522 210V254M551 210V254M567 210V254M356 229H577M356 236H577"
        stroke="#db813d"
        strokeWidth="3"
      />
      <Path fill="#864523" d="M352 255H591V283H352ZM352 202H588V210H352Z" />
      {[342, 415, 489, 580, 607].map((x) => (
        <G key={x}>
          <Rect x={x} y="195" width="9" height="98" fill="#582e22" />
          <Rect x={x} y="195" width="3" height="98" fill="#c87a34" />
        </G>
      ))}
      <Path fill="#442e20" d="M322 251H518V260H322ZM335 260H511V290H335Z" />
      <Path fill="#ba662d" d="M338 261H508V281H338Z" />
      <Path stroke="#efae52" strokeWidth="3" d="M320 251H520M341 262H509M312 293H487" />
      {[363, 411, 459].map((x) => (
        <G key={x} transform={`translate(${x} 0)`}>
          <Path d="M-7 277L-10 298M7 277L10 298M-8 290H9" stroke="#46291c" strokeWidth="4" />
          <Rect x="-14" y="272" width="28" height="6" rx="2" fill="#74391c" />
          <Rect x="-14" y="271" width="28" height="3" rx="1.5" fill="#ffbe57" />
        </G>
      ))}
      <Path fill="#924320" d="M437 241H461Q456 254 449 251Q441 251 437 241ZM380 243H400L396 251H385Z" />
      <Leaves at="translate(490 249) scale(.37)" color="#276341" />
      <Leaves at="translate(566 282) scale(.84)" color="#316538" />
      <Leaves at="translate(541 287) scale(.55)" color="#5c923f" />
      {/* Long sweeping eaves and gilded bargeboards. */}
      <Path fill="#133f34" d="M411 78H552Q603 165 659 176L624 205H314Z" />
      <Path fill="#24604c" d="M417 87H551Q579 146 648 176H495Z" />
      <Path
        d="M423 98H555M463 110H563M467 123H573M485 138H588M494 153H607M505 168H628"
        stroke="#133e36"
        strokeWidth="5"
      />
      <Path
        d="M552 87Q590 166 660 175M507 178H652M411 79H555Q570 78 568 60"
        fill="none"
        stroke="#ee9840"
        strokeWidth="6"
      />
      <Path d="M414 76H548Q572 78 571 52M510 183H643" fill="none" stroke="#ffe08a" strokeWidth="3" />
      <Path fill="#122f2a" d="M283 194Q375 163 417 64Q452 160 551 194L529 208H304Z" />
      <Path fill="#824021" d="M311 190Q382 154 418 82Q460 157 529 190Z" />
      <Path fill="#a95725" d="M338 182Q390 149 418 99Q449 152 496 182Z" />
      <Path d="M359 175H478M372 163H463M386 150H448M397 137H438M410 123H427" stroke="#783c22" strokeWidth="5" />
      <Path
        d="M277 162Q277 188 299 182Q386 144 417 64Q454 151 539 184Q557 190 558 164"
        stroke="#ffbc59"
        strokeWidth="8"
        fill="none"
      />
      <Path
        d="M275 154Q274 193 300 183Q382 150 417 64Q455 153 535 183Q565 195 561 154M310 190H526"
        stroke="#ffe49a"
        strokeWidth="3"
        fill="none"
      />
      <Path d="M409 75Q420 66 408 51Q428 62 418 76L408 86Z" fill="#ffc769" />
      <Circle cx="418" cy="154" r="23" fill={night} stroke={gold} strokeWidth="3" />
      <G transform="translate(398 134)">
        <Petals />
      </G>
      {[321, 381, 456, 529, 610].map((x) => (
        <Lantern key={x} x={x} y={x === 610 ? 187 : 196} size={x === 610 ? 0.95 : 0.76} />
      ))}
      <Path fill="none" d="M603 261H690M603 275H690M658 251V295M635 254V295" stroke="#68331d" strokeWidth="6" />
      <Path stroke="#ffc36b" strokeWidth="2" d="M601 258H690" />
    </G>
  );
}

// A riverside restaurant at dusk. Shared vector artwork stays sharp from handsets to tablets.
export const Riverside = memo(function Riverside({ width }: { width: number }) {
  return (
    <Svg width={width} height={(width * 420) / 720} viewBox="0 0 720 420">
      <Defs>
        <LinearGradient id="sky" x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop offset="0" stopColor={night} />
          <Stop offset=".32" stopColor="#236755" />
          <Stop offset=".74" stopColor="#78b78a" />
          <Stop offset="1" stopColor="#ffdd82" />
        </LinearGradient>
        <LinearGradient id="window" x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop offset="0" stopColor="#9b4223" />
          <Stop offset=".68" stopColor="#ffb743" />
          <Stop offset="1" stopColor="#c05727" />
        </LinearGradient>
        <LinearGradient id="river" x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop offset="0" stopColor="#8fc9a5" />
          <Stop offset=".4" stopColor="#359381" />
          <Stop offset="1" stopColor={night} />
        </LinearGradient>
        <RadialGradient id="light">
          <Stop offset="0" stopColor="#ffdc7c" stopOpacity=".96" />
          <Stop offset="1" stopColor="#ffcb68" stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Rect width="720" height="290" fill="url(#sky)" />
      <Circle cx="220" cy="188" r="175" fill="url(#light)" />
      <Circle cx="220" cy="188" r="56" fill="#ffe598" />
      <Circle cx="220" cy="188" r="64" fill="none" stroke="#ffdf8c" opacity=".55" />
      <Path
        d="M40 165H187Q168 151 144 157Q118 138 89 160ZM244 136H337Q324 128 308 129Q289 114 272 131ZM515 69H647Q612 58 573 65Z"
        fill="#ffe39d"
        opacity=".45"
      />
      <Path
        d="M137 108Q146 104 154 115Q155 104 166 102M182 78Q191 79 195 87Q197 78 206 77M289 99Q296 93 305 105Q307 95 317 96"
        stroke="#123f38"
        strokeWidth="3"
        fill="none"
        strokeLinecap="round"
      />
      <Path
        d="M0 185Q68 132 138 206Q159 211 184 204Q237 177 255 204Q306 186 339 168Q363 152 414 178L720 160V270H0Z"
        fill="#679d76"
      />
      <Path
        d="M0 171Q67 160 135 209Q179 240 240 215Q267 194 310 205Q382 225 484 168L720 160V269H0Z"
        fill="#3e8065"
      />
      <Path d="M0 192Q55 177 157 233L242 250Q300 214 375 226L720 174V281H0Z" fill="#226350" />
      <Rect y="254" width="720" height="166" fill="url(#river)" />
      <Path
        d="M0 254H720M22 270H324M15 299H171M41 325H113M136 345H212M245 365H331M159 391H423"
        stroke="#96c693"
        strokeWidth="3"
      />
      <Path
        d="M156 255H277M198 261H271M162 265H244M186 271H229M191 277H260M219 285H247M193 288H226M171 297H234M203 303H231M218 311H244M180 323H217M184 340H204"
        stroke="#ffdf89"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <Path fill="#3a735d" d="M322 310L608 311L663 360L493 349L421 361L466 344L297 337L352 331L288 324Z" />
      <Path
        d="M329 318H580M389 324H482M353 329H424M479 332H526M398 340H462M422 350H457"
        stroke="#e7ae58"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <Palm at="translate(628 127) scale(.92)" color="#1b5443" />
      <Palm at="translate(707 86) scale(1.42)" color="#103f37" />
      <Pavilion />
      <Path
        d="M5 294Q42 307 125 302L149 293L134 310L36 314ZM68 296L79 273H112L125 296L114 292H78Z"
        fill="#133d35"
      />
      <Path d="M67 288L82 272H113L127 288Z" fill="#f4ac4d" />
      <Path d="M77 288V306M118 288V304" stroke="#153f35" strokeWidth="3" />
      <Lantern x={94} y={287} size={0.33} />
      <Palm at="translate(35 128) scale(.79)" color="#12503f" />
      <Palm at="translate(7 66) scale(1.2)" color={night} />
      <Path d="M-4 6Q83 63 179 48T360 -6M528 -8Q600 54 723 8" stroke={night} strokeWidth="3" fill="none" />
      {[
        [42, 29],
        [98, 45],
        [156, 51],
        [214, 43],
        [278, 28],
        [331, 10],
        [559, 11],
        [608, 24],
        [660, 25],
        [704, 16],
      ].map(([x, y]) => (
        <G key={x}>
          <Circle cx={x} cy={y + 5} r="17" fill="url(#light)" />
          <Circle cx={x} cy={y + 5} r="4" fill="#ffe8a3" />
        </G>
      ))}
      <Path
        d="M0 282Q49 293 54 332Q111 320 199 420H0ZM356 420Q438 359 539 354Q648 326 720 223V420Z"
        fill={night}
      />
      <Leaves at="translate(64 360) rotate(-14) scale(1.2)" color="#368361" />
      <Leaves at="translate(121 385) rotate(42)" color="#65a363" />
      <Leaves at="translate(634 345) scale(1.6)" color="#317958" />
      <Leaves at="translate(591 369) rotate(-23) scale(1.08)" color="#569756" />
      <Leaves at="translate(706 365) rotate(-18) scale(1.7)" color="#0b4439" />
      <Leaves at="translate(69 391) rotate(27) scale(1.46)" color="#0d483b" />
      <Leaves at="translate(519 404) rotate(-27)" color="#317958" />
      <Path d="M0 354Q95 355 189 388Q286 431 417 392Q595 353 720 352V420H0Z" fill={night} />
    </Svg>
  );
});
