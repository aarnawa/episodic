/**
 * Seed data. The people are fictional; the shows are real and imported from TVmaze. The
 * discussions are written for this project so AI overviews have real material to summarise:
 * agreement, praise, complaints and arguments, with a few spoiler-tagged lines.
 */

export interface SeedUser {
  handle: string;
  displayName: string;
  bio: string;
}

export const USERS: SeedUser[] = [
  {
    handle: 'marisol_v',
    displayName: 'Marisol Vega',
    bio: 'Watches everything twice. Writes about the second time.',
  },
  {
    handle: 'teddy_watches',
    displayName: 'Teddy Okafor',
    bio: 'Prestige drama, bad sitcoms, no in-between.',
  },
  {
    handle: 'june_halvorsen',
    displayName: 'June Halvorsen',
    bio: 'Cinematography nerd. Will pause to look at a lamp.',
  },
  {
    handle: 'kwame_a',
    displayName: 'Kwame Asante',
    bio: 'Here for the scores and the cold opens.',
  },
  { handle: 'noor_h', displayName: 'Noor Haddad', bio: 'Weekly watcher. No spoilers, I mean it.' },
  { handle: 'pip_lund', displayName: 'Pippa Lund', bio: 'Kitchen-show apologist.' },
  {
    handle: 'sam_whitlock',
    displayName: 'Sam Whitlock',
    bio: 'Rewatching the classics one finale at a time.',
  },
  { handle: 'ravi_s', displayName: 'Ravi Subramaniam', bio: 'Plot holes are my cardio.' },
  { handle: 'elodie_c', displayName: 'Élodie Carrel', bio: 'Performance over plot, every time.' },
  {
    handle: 'ben_tran',
    displayName: 'Ben Tran',
    bio: 'Thinks every show is two episodes too long.',
  },
  {
    handle: 'ana_ruiz',
    displayName: 'Ana Ruiz',
    bio: 'Catching up on everything I missed in college.',
  },
  { handle: 'hollis_k', displayName: 'Hollis Kemp', bio: 'Theory guy. Sorry in advance.' },
];

/** Shows imported by name; the first TVmaze match wins unless a year is given. */
export const SHOWS: Array<{ name: string; premiered?: string }> = [
  { name: 'Breaking Bad' },
  { name: 'Severance' },
  { name: 'The Bear' },
  { name: 'Better Call Saul' },
  { name: 'Succession' },
  { name: 'The Last of Us' },
  { name: 'Andor' },
  { name: 'Shōgun', premiered: '2024' },
  { name: 'Slow Horses' },
  { name: 'The White Lotus' },
  { name: 'Fleabag' },
  { name: 'Abbott Elementary' },
  { name: 'Stranger Things' },
  { name: 'The Leftovers' },
  { name: 'Mad Men' },
  { name: 'The Sopranos' },
  { name: 'The Wire' },
  { name: 'Twin Peaks', premiered: '1990' },
  { name: 'Fargo' },
  { name: 'Atlanta' },
  { name: 'Barry' },
  { name: 'Reservation Dogs' },
  { name: 'What We Do in the Shadows' },
  { name: 'Ted Lasso' },
  { name: 'Arcane: League of Legends' },
  { name: 'Dark' },
  { name: 'Mr. Robot' },
  { name: 'Halt and Catch Fire' },
  { name: 'The Americans' },
  { name: 'Hacks' },
  { name: 'Only Murders in the Building' },
  { name: 'Peaky Blinders' },
  { name: 'Chernobyl' },
  { name: 'Mindhunter' },
  { name: 'House of the Dragon' },
  { name: 'The Expanse' },
  { name: 'Battlestar Galactica', premiered: '2003' },
  { name: 'Lost' },
  { name: 'Friday Night Lights' },
  { name: 'The Good Place' },
];

export interface SeedPost {
  by: string;
  body: string;
  /** Net votes to give it, from other seed users. */
  votes?: number;
  replies?: Array<{ by: string; body: string }>;
}

export interface SeedLog {
  by: string;
  /** 1–10 (half-stars). */
  rating: number;
  liked?: boolean;
  review?: string;
  spoilers?: boolean;
}

export interface SeedEpisode {
  season: number;
  episode: number;
  posts: SeedPost[];
  logs: SeedLog[];
}

export const DISCUSSIONS: Array<{ show: string; episodes: SeedEpisode[] }> = [
  {
    show: 'Breaking Bad',
    episodes: [
      {
        season: 5,
        episode: 14,
        posts: [
          {
            by: 'sam_whitlock',
            votes: 9,
            body: 'I knew the reputation going in and it still flattened me. The cold open back at the first cook site, then cutting to the desert, is such a cruel piece of structure. You see who they were and then what is left.',
            replies: [
              {
                by: 'june_halvorsen',
                body: 'The way the cold open fades the first cook into the present-day desert is one of the best transitions in the whole show.',
              },
              {
                by: 'ben_tran',
                body: 'Agreed, and the episode never lets up after that. No filler scene anywhere.',
              },
            ],
          },
          {
            by: 'elodie_c',
            votes: 8,
            body: 'Bryan Cranston in the phone call scene. He is performing cruelty for the police listening in, and you can see the man underneath trying to protect Skyler at the same time. Two performances in one take.',
            replies: [
              {
                by: 'marisol_v',
                body: 'On rewatch that call is even worse. You understand what he is doing and it still sounds monstrous.',
              },
            ],
          },
          {
            by: 'kwame_a',
            votes: 6,
            body: 'Rian Johnson directing this is no accident. Every frame in the desert feels huge and empty, like the landscape is passing judgement.',
          },
          {
            by: 'teddy_watches',
            votes: 5,
            body: 'Hank gets the dignified ending he deserved. ||His last line is the one everyone quotes,|| but his face just before it is the real moment.',
          },
          {
            by: 'ravi_s',
            votes: 1,
            body: 'Unpopular opinion: it is a perfect episode, but it is so relentless that I find it hard to rewatch. Every scene is the worst day of someone’s life.',
            replies: [
              {
                by: 'sam_whitlock',
                body: 'That is kind of the point though? The show spent five seasons earning this.',
              },
            ],
          },
          {
            by: 'noor_h',
            votes: 4,
            body: 'Watched this weekly when it aired and the knife fight in the kitchen made the whole room go silent. Walt Jr. standing between them is unbearable.',
          },
          {
            by: 'hollis_k',
            votes: 2,
            body: 'The barrel scene is the thesis of the show. All that money and he cannot buy back one person, and Jack leaves him exactly one barrel like a tip.',
          },
          {
            by: 'pip_lund',
            votes: 3,
            body: 'Moira Walley-Beckett’s script deserves as much credit as the direction. The dialogue is so spare. Nobody says anything they do not need to.',
          },
        ],
        logs: [
          {
            by: 'sam_whitlock',
            rating: 10,
            liked: true,
            review:
              'The best hour of television I have seen. Structure, performances and direction all at their peak at once.',
          },
          {
            by: 'elodie_c',
            rating: 10,
            liked: true,
            review:
              'Cranston and Anna Gunn carry the kitchen and the phone call. Devastating, and never cheap about it.',
          },
          {
            by: 'ravi_s',
            rating: 9,
            review:
              'Flawless, and almost too punishing to revisit. I respect it more than I enjoy it.',
          },
          {
            by: 'kwame_a',
            rating: 10,
            liked: true,
            review:
              'The desert has never looked so lonely. Rian Johnson understood the assignment.',
          },
          {
            by: 'noor_h',
            rating: 10,
            liked: true,
            review: 'Saw it live with friends; nobody spoke for ten minutes after.',
          },
        ],
      },
      {
        season: 5,
        episode: 16,
        posts: [
          {
            by: 'marisol_v',
            votes: 8,
            body: '"I did it for me. I liked it. I was good at it." Five seasons of excuses, and the finale finally lets him say it. That confession is the ending for me, more than the shootout.',
            replies: [
              {
                by: 'elodie_c',
                body: 'And Skyler’s face when he says it. She has waited years to hear the truth.',
              },
              { by: 'teddy_watches', body: 'The quiet scenes are what make this finale work.' },
            ],
          },
          {
            by: 'ravi_s',
            votes: 6,
            body: 'I love it but it is very neat. Every loose end gets tied in one trip: Gretchen and Elliott, Lydia, Jack, Jesse. Walt has a plan for everything and every plan works. That is a bit convenient for a show that loved consequences.',
            replies: [
              {
                by: 'hollis_k',
                body: 'Counterpoint: it is the first time all season Walt is thinking clearly, because he has nothing left to protect.',
              },
              { by: 'ben_tran', body: 'I am with Ravi. It is satisfying rather than surprising.' },
            ],
          },
          {
            by: 'kwame_a',
            votes: 7,
            body: '"Baby Blue" over the final shot is an all-timer needle drop. He dies in a lab, the only place he ever felt at home.',
          },
          {
            by: 'june_halvorsen',
            votes: 4,
            body: 'Jesse screaming as he drives away through the gate is pure release after how long he was chained up. Aaron Paul doesn’t need a single line.',
          },
          {
            by: 'teddy_watches',
            votes: 5,
            body: 'Badger and Skinny Pete with laser pointers as "the two best hitmen west of the Mississippi" is exactly the right amount of comedy for a finale this grim.',
          },
          {
            by: 'sam_whitlock',
            votes: 3,
            body: 'Compared with Ozymandias it is a slower, sadder episode. Ozymandias is the climax, Felina is the epilogue, and I think that is right.',
          },
          {
            by: 'pip_lund',
            votes: 2,
            body: 'The ricin in the stevia is such a small detail paid off so cleanly. Lydia’s routine was set up way back.',
          },
        ],
        logs: [
          {
            by: 'marisol_v',
            rating: 9,
            liked: true,
            review:
              'A confession disguised as a heist. The kitchen scene with Skyler is the true ending.',
          },
          {
            by: 'ravi_s',
            rating: 7,
            review: 'Satisfying, but too tidy. Every plan works the first time.',
          },
          {
            by: 'kwame_a',
            rating: 9,
            liked: true,
            review: 'Baby Blue, the lab, the smile. A perfect last image.',
          },
          { by: 'ben_tran', rating: 7, review: 'Closure over surprise. Good, not great.' },
          {
            by: 'june_halvorsen',
            rating: 9,
            liked: true,
            review: 'Jesse’s escape alone is worth the hour.',
          },
        ],
      },
    ],
  },
  {
    show: 'Severance',
    episodes: [
      {
        season: 1,
        episode: 1,
        posts: [
          {
            by: 'noor_h',
            votes: 7,
            body: 'That opening with Helly on the conference table and a voice asking "Who are you?" through a speaker is such a confident hook. You learn the rules exactly as fast as she does.',
            replies: [
              {
                by: 'hollis_k',
                body: 'And the survey questions are so specific and so pointless. Immediately creepy.',
              },
            ],
          },
          {
            by: 'june_halvorsen',
            votes: 8,
            body: 'The production design is the star. Endless white corridors, green carpet, those chunky retro computers. It looks like 1980s office furniture designed by a cult.',
          },
          {
            by: 'elodie_c',
            votes: 5,
            body: 'Adam Scott is so good at playing two halves of one sad man. Outie Mark crying in his car before work is the saddest thing in the episode.',
          },
          {
            by: 'ben_tran',
            votes: 2,
            body: 'Strong pilot but slow. I understand they are building a world, but a few scenes are just people standing in corridors.',
            replies: [
              {
                by: 'june_halvorsen',
                body: 'The corridors are the point though. Every walk to the elevator feels a bit longer than it should.',
              },
            ],
          },
          {
            by: 'teddy_watches',
            votes: 4,
            body: 'Tramell Tillman as Milchick is unsettling in the best way. He is always smiling and never actually friendly.',
          },
          {
            by: 'ravi_s',
            votes: 3,
            body: 'The numbers that feel "scary" in macrodata refinement is the most mysterious job description on TV and I need to know what it is immediately.',
          },
          {
            by: 'ana_ruiz',
            votes: 4,
            body: 'Started this on a whim and watched three episodes straight. The music box score gets stuck in your head.',
          },
          {
            by: 'hollis_k',
            votes: 1,
            body: 'Theory: Petey leaving is not a firing. ||The photo and the card he leaves behind are the first thread the season pulls.||',
          },
        ],
        logs: [
          {
            by: 'noor_h',
            rating: 9,
            liked: true,
            review: 'A pilot that trusts you to be confused. The opening scene is perfect.',
          },
          {
            by: 'june_halvorsen',
            rating: 9,
            liked: true,
            review: 'Best-looking show on TV. Every frame is symmetrical and wrong.',
          },
          {
            by: 'ben_tran',
            rating: 7,
            review: 'Great world, sleepy pacing. It gets better quickly.',
          },
          {
            by: 'elodie_c',
            rating: 8,
            review: 'Adam Scott in the car carries the emotional weight.',
          },
          {
            by: 'ana_ruiz',
            rating: 9,
            liked: true,
            review: 'Instantly hooked. The score is doing so much.',
          },
        ],
      },
      {
        season: 1,
        episode: 9,
        posts: [
          {
            by: 'hollis_k',
            votes: 9,
            body: 'The overtime contingency is such a clean idea: the innies wake up in their outie lives with no time to explain. The whole episode is a ticking clock.',
            replies: [
              {
                by: 'noor_h',
                body: 'And Dylan holding the switches open in the security office is the real hero moment.',
              },
            ],
          },
          {
            by: 'elodie_c',
            votes: 8,
            body: 'Britt Lower at the gala, realising who she is on the outside. Her speech is terrifying and thrilling at the same time.',
          },
          {
            by: 'marisol_v',
            votes: 7,
            body: '||Ms. Casey is Gemma.|| I gasped out loud. The show has been telling us all season and it still lands.',
            replies: [
              { by: 'ravi_s', body: 'In hindsight the wellness sessions were screaming it.' },
            ],
          },
          {
            by: 'ben_tran',
            votes: 3,
            body: 'Incredible episode, but ending on a hard cut mid-reveal felt manipulative. I wanted one more minute.',
            replies: [
              {
                by: 'teddy_watches',
                body: 'One more minute and it would not be the cliffhanger everyone talked about for three years.',
              },
            ],
          },
          {
            by: 'kwame_a',
            votes: 5,
            body: 'The score in the last ten minutes keeps rising and never resolves. You feel your shoulders creeping up to your ears.',
          },
          {
            by: 'teddy_watches',
            votes: 4,
            body: 'Irving driving to Burt’s house is the quietest storyline and somehow the saddest. John Turturro barely says anything.',
          },
          {
            by: 'ana_ruiz',
            votes: 3,
            body: 'I watched it at 1am and could not sleep afterwards. Best season finale I have seen in years.',
          },
        ],
        logs: [
          {
            by: 'hollis_k',
            rating: 10,
            liked: true,
            review:
              'The tightest finale structure I have seen. Every storyline is on the same clock.',
          },
          {
            by: 'marisol_v',
            rating: 10,
            liked: true,
            review: 'Earned every reveal. I rewatched the season immediately.',
          },
          { by: 'ben_tran', rating: 8, review: 'Fantastic, but the hard cut ending is a cheat.' },
          {
            by: 'elodie_c',
            rating: 9,
            liked: true,
            review: 'Britt Lower’s gala scene is the season’s best performance.',
          },
          { by: 'kwame_a', rating: 9, review: 'The score does half the work and it is glorious.' },
        ],
      },
    ],
  },
  {
    show: 'The Bear',
    episodes: [
      {
        season: 2,
        episode: 6,
        posts: [
          {
            by: 'pip_lund',
            votes: 9,
            body: 'Fishes is the most stressful hour of TV I have ever sat through, and I mean it as a compliment. You understand every character in the present after one Christmas dinner.',
            replies: [
              { by: 'elodie_c', body: 'You finally see where Carmy learned to flinch.' },
              { by: 'ben_tran', body: 'It is brilliant and I never want to watch it again.' },
            ],
          },
          {
            by: 'elodie_c',
            votes: 8,
            body: 'Jamie Lee Curtis as Donna is a career-best performance. She is funny, frightening and heartbreaking within the same minute.',
          },
          {
            by: 'ben_tran',
            votes: 4,
            body: 'Over an hour is too long for this. I get that the length is the point, but by the 45-minute mark I was exhausted rather than moved.',
            replies: [
              {
                by: 'pip_lund',
                body: 'Being exhausted is what Christmas in that house felt like, though.',
              },
              { by: 'ravi_s', body: 'I agree with Ben. A tighter version would hit harder.' },
            ],
          },
          {
            by: 'june_halvorsen',
            votes: 5,
            body: 'The camera never settles. It is always handheld, always too close, always crowded. The kitchen has never felt this small.',
          },
          {
            by: 'teddy_watches',
            votes: 5,
            body: 'The cameo list is absurd: Bob Odenkirk, Sarah Paulson, John Mulaney, Gillian Jacobs. And nobody feels like a stunt. They all feel like family.',
          },
          {
            by: 'marisol_v',
            votes: 3,
            body: 'Odenkirk as Uncle Lee and Richie squaring off over the table made me tense up physically. That fork moment!',
          },
          {
            by: 'noor_h',
            votes: 4,
            body: '||The car through the front of the house|| is such a jolting way to end it. No resolution, no lesson, just the next disaster.',
          },
        ],
        logs: [
          {
            by: 'pip_lund',
            rating: 10,
            liked: true,
            review:
              'An hour-long panic attack with the best ensemble on TV. Jamie Lee Curtis is unforgettable.',
          },
          {
            by: 'elodie_c',
            rating: 10,
            liked: true,
            review:
              'The family the series has been about, finally on screen. Donna is a towering performance.',
          },
          {
            by: 'ben_tran',
            rating: 6,
            review: 'Too long and too loud for me. I admire it more than I like it.',
          },
          {
            by: 'june_halvorsen',
            rating: 9,
            review: 'Claustrophobic camerawork turned up to eleven.',
          },
          { by: 'ravi_s', rating: 7, review: 'Great performances, could lose fifteen minutes.' },
        ],
      },
      {
        season: 2,
        episode: 7,
        posts: [
          {
            by: 'marisol_v',
            votes: 9,
            body: 'Forks might be my favourite episode of the series. Richie polishing forks at dawn, slowly realising that care is a kind of respect, is such a simple and beautiful arc.',
            replies: [
              {
                by: 'pip_lund',
                body: 'The whole episode is about finding dignity in the work. It is the heart of the show.',
              },
            ],
          },
          {
            by: 'elodie_c',
            votes: 8,
            body: 'Ebon Moss-Bachrach finally gets a whole episode and he is magnificent. You see Richie stop performing toughness for the first time.',
          },
          {
            by: 'teddy_watches',
            votes: 7,
            body: 'Richie belting "Love Story" alone in his car is pure joy. I rewound it twice.',
            replies: [{ by: 'ana_ruiz', body: 'Funniest and most sincere moment of the season.' }],
          },
          {
            by: 'kwame_a',
            votes: 5,
            body: 'Olivia Colman as Chef Terry peeling mushrooms and talking about time is a small scene that holds the whole season’s thesis.',
          },
          {
            by: 'ben_tran',
            votes: 4,
            body: 'After Fishes this is exactly the right follow-up. Calm, warm and about something hopeful. And it is not too long!',
          },
          {
            by: 'ravi_s',
            votes: 2,
            body: 'Lovely episode, but the transformation is a bit quick? One week of polishing forks and he is a new man.',
            replies: [
              {
                by: 'marisol_v',
                body: 'I read it as him finally being allowed to change, not changing overnight.',
              },
            ],
          },
          {
            by: 'pip_lund',
            votes: 3,
            body: 'As someone who has worked front of house: the bit where Richie sees how the service team anticipates every guest is painfully accurate.',
          },
        ],
        logs: [
          {
            by: 'marisol_v',
            rating: 10,
            liked: true,
            review: 'A redemption arc in one hour that never feels rushed. Pure warmth.',
          },
          {
            by: 'elodie_c',
            rating: 10,
            liked: true,
            review: 'Ebon Moss-Bachrach finally gets the spotlight and runs with it.',
          },
          {
            by: 'teddy_watches',
            rating: 9,
            liked: true,
            review: 'Love Story in the car. That is the review.',
          },
          { by: 'ravi_s', rating: 8, review: 'Beautiful, slightly too quick a turnaround.' },
          { by: 'ben_tran', rating: 9, review: 'The palate cleanser the season needed.' },
        ],
      },
    ],
  },
];
