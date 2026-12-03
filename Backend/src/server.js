const mongoose = require('mongoose');
const dotenv = require('dotenv');
dotenv.config();

const { createApp } = require('./app');

const PORT = process.env.PORT || 5000;
const app = createApp();

mongoose.connect(process.env.MONGO_URI)
    .then(() => console.log('MongoDB Connected'))
    .catch(err => console.log(err));

app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
