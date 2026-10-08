import express, { json } from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import connectDB from './config/db.js'
import academicTermRoutes from './routes/academicTermRoutes.js'
import courseRoutes from './routes/courseRoutes.js'

dotenv.config()

connectDB()


//ENV VARIABLES
const allowedOrigins = process.env.ALLOWED_ORGIGINS || 'http://localhost:5173'
const port = process.env.PORT
const app = express()



app.use(cors({ origin: allowedOrigins }))
app.use(json())
app.use('/api/academic-terms', academicTermRoutes)
app.use('/api/courses', courseRoutes)

app.listen(port, (err)=>{
    console.log(`Server is listeting on port ${port}`)
})
