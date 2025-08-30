const express = require('express')
const app = express()
const bcrypt = require('bcrypt')
const {open} = require('sqlite')
const sqlite3 = require('sqlite3')
const path = require('path')
const dbPath = path.join(__dirname, 'twitterClone.db')
const jwt = require('jsonwebtoken')
app.use(express.json())
let db = null

//initilize database and server
const initilizeDbandServer = async () => {
  try {
    db = await open({
      filename: dbPath,
      driver: sqlite3.Database,
    })
    app.listen(3000, () => {
      console.log('Server running at http://localhost/3000')
    })
  } catch (e) {
    console.log(`Db error:${e.message}`)
    process.exit(1)
  }
}
initilizeDbandServer()

//authorizated token verification
const authenticateToken = (request, response, next) => {
  const authHeader = request.headers['authorization']
  let jwtToken
  if (authHeader !== undefined) {
    jwtToken = authHeader.split(' ')[1]
  }
  if (jwtToken === undefined) {
    response.status(401).send('Invalid JWT Token')
  } else {
    jwt.verify(jwtToken, 'mySecretCode', async (error, payload) => {
      if (error) {
        response.status(401).send('Invalid JWT Token')
      } else {
        request.username = payload.username
        next()
      }
    })
  }
}

//register Api
app.post('/register/', async (request, response) => {
  const {username, password, name, gender} = request.body
  const query = `select * from user where username='${username}';`
  const result = await db.get(query)
  if (result === undefined) {
    if (password.length < 6) {
      response.status(400).send('Password is too short')
    } else {
      const hashedPassword = await bcrypt.hash(password, 10)
      const insertQuery = `insert into user(name,username,password,gender) values('${name}','${username}','${hashedPassword}','${gender}');`
      await db.run(insertQuery)
      response.status(200).send('User created successfully')
    }
  } else {
    response.status(400).send('User already exists')
  }
})

//login api
app.post('/login/', async (request, response) => {
  const {username, password} = request.body
  const query = `select * from user where username='${username}';`
  const result = await db.get(query)
  if (result === undefined) {
    response.status(400).send('Invalid user')
  } else {
    const isPasswordMactched = await bcrypt.compare(password, result.password)
    if (isPasswordMactched === true) {
      const payload = {
        username: username,
      }
      const jwtToken = jwt.sign(payload, 'mySecretCode')
      response.send({jwtToken})
    } else {
      response.status(400).send('Invalid password')
    }
  }
})

//function to get userId from the current user
const getUserId = async username => {
  const getUserIdQuery = `select user_id from user where username='${username}';`
  const user = await db.get(getUserIdQuery)
  return user.user_id
}

//api to Returns the latest tweets of people whom the user follows. Return 4 tweets at a time
app.get('/user/tweets/feed/', authenticateToken, async (request, response) => {
  const userId = await getUserId(request.username)
  const query = `select u.username,t.tweet,t.date_time as dateTime from tweet t inner join follower f on t.user_id=f.following_user_id inner join user u on u.user_id=t.user_id where f.follower_user_id=${userId} order by t.date_time DESC limit 4;`
  const res = await db.all(query)
  response.send(res)
})

//Api to Returns the list of all names of people whom the user follows
app.get('/user/following/', authenticateToken, async (request, response) => {
  const userId = await getUserId(request.username)
  const query = `select name from user where user_id in (select following_user_id from follower where follower_user_id = ${userId});`
  const res = await db.all(query)
  response.send(res)
})

//Api to Returns the list of all names of people who follows the user
app.get('/user/followers/', authenticateToken, async (request, response) => {
  const userId = await getUserId(request.username)
  const query = `select name from user where user_id in (select follower_user_id from follower where following_user_id = ${userId});`
  const res = await db.all(query)
  response.send(res)
})

//Api-6
app.get('/tweets/:tweetId/', authenticateToken, async (request, response) => {
  const {tweetId} = request.params
  const userId = await getUserId(request.username)
  const tweetExistOnFollowinguser = `select * from tweet where tweet_id=${tweetId} and user_id in(select following_user_id from follower where follower_user_id=${userId});`
  const checkingPoint = await db.get(tweetExistOnFollowinguser)
  if (checkingPoint === undefined) {
    response.status(401).send('Invalid Request')
  } else {
    const final_quer = `select tweet,(select count(*) from like where tweet_id=${tweetId}) as likes,(select count(*) from reply where tweet_id=${tweetId}) as replies,date_time as dateTime from tweet where tweet_id=${tweetId};`
    const final_res = await db.get(final_quer)
    response.send(final_res)
  }
})

//Api-7
app.get(
  '/tweets/:tweetId/likes/',
  authenticateToken,
  async (request, response) => {
    const {tweetId} = request.params
    const userId = await getUserId(request.username)
    const tweetExistOnFollowinguser = `select * from tweet where tweet_id=${tweetId} and user_id in(select following_user_id from follower where follower_user_id=${userId});`
    const checkingPoint = await db.get(tweetExistOnFollowinguser)
    if (checkingPoint === undefined) {
      response.status(401).send('Invalid Request')
    } else {
      const final_quer = `select user.username from like inner join user on like.user_id = user.user_id where like.tweet_id=${tweetId};`
      const final_res = await db.all(final_quer)
      const arr = final_res.map(user => user.username)
      response.send({likes: arr})
    }
  },
)

//Api-8
app.get(
  '/tweets/:tweetId/replies/',
  authenticateToken,
  async (request, response) => {
    const {tweetId} = request.params
    const username = request.username
    const userId = await getUserId(username)

    // Step 1: Check if user is following the tweet's author
    const tweetAccessQuery = `
    SELECT tweet.tweet
    FROM tweet
    JOIN user ON tweet.user_id = user.user_id
    WHERE tweet.tweet_id = ?
      AND tweet.user_id IN (
        SELECT following_user_id
        FROM follower
        WHERE follower_user_id = ?
      );
  `
    const tweetRow = await db.get(tweetAccessQuery, [tweetId, userId])

    if (!tweetRow) {
      response.status(401).send('Invalid Request')
      return
    }

    const repliesQuery = `
    SELECT user.name, reply.reply
    FROM reply
    JOIN user ON reply.user_id = user.user_id
    WHERE reply.tweet_id = ?;
  `
    const replies = await db.all(repliesQuery, [tweetId])

    response.send({
      replies: replies,
    })
  },
)

//Apit-9
app.get('/user/tweets/', authenticateToken, async (request, response) => {
  const userId = await getUserId(request.username)
  const query = `SELECT tweet,
  (SELECT COUNT(like_id) FROM like WHERE tweet_id = t.tweet_id) AS likes,
  (SELECT COUNT(reply_id) FROM reply WHERE tweet_id = t.tweet_id) AS replies,
  t.date_time AS dateTime 
  FROM tweet t WHERE t.user_id = ${userId};`
  const res = await db.all(query)
  const fi = res.map(ress => ress)
  response.send(fi)
})

//Api-10
app.post('/user/tweets/', authenticateToken, async (request, response) => {
  const userId = await getUserId(request.username)
  const {tweet} = request.body
  const date = new Date().toISOString().replace('T', ' ').slice(0, 19)
  const query = `insert into tweet(tweet,user_id,date_time) values ('${tweet}',${userId},'${date}');`
  await db.run(query)
  response.send('Created a Tweet')
})

//Api-11
app.delete(
  '/tweets/:tweetId/',
  authenticateToken,
  async (request, response) => {
    const {tweetId} = request.params
    const userId = await getUserId(request.username)
    const query = `select user_id from tweet where tweet_id =${tweetId};`
    const obtained = await db.get(query)
    if (obtained.user_id === userId) {
      const querrry = `delete from tweet where tweet_id=${tweetId};`
      await db.run(querrry)
      response.send('Tweet Removed')
    } else {
      response.status(401).send('Invalid Request')
    }
  },
)

module.exports = app
