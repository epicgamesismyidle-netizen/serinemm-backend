require('dotenv').config();
const express = require('express');
const axios = require('axios');
const bodyParser = require('body-parser');
const crypto = require('crypto');

const app = express();
app.use(bodyParser.json());

const APP_KEY = process.env.TTPAY_APP_KEY;
const SECRET_KEY = process.env.TTPAY_SECRET;
const CALLBACK_URL = process.env.CALLBACK_URL;

// --- In-memory deal store for demo; replace with DB in production ---
let deals = {};

// --- Utility: Decrypt TTPay callback ---
function decryptCallback(encryptedData) {
    // Example AES-256-CBC decryption; follow TTPay docs for exact method
    const iv = Buffer.from(encryptedData.iv, 'hex');
    const encryptedText = Buffer.from(encryptedData.data, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-cbc', Buffer.from(SECRET_KEY, 'utf8'), iv);
    let decrypted = decipher.update(encryptedText, 'base64', 'utf8');
    decrypted += decipher.final('utf8');
    return JSON.parse(decrypted);
}

// --- Create Deal Endpoint ---
app.post('/create_deal', async (req, res) => {
    const { coin, amount, item } = req.body;
    if (!coin || !amount || !item) return res.status(400).json({ error: 'Missing parameters' });

    const orderId = 'DEAL-' + Math.floor(Math.random() * 1000000);

    try {
        const response = await axios.post('https://api.ttpay.io/create_order', {
            appid: APP_KEY,
            order_id: orderId,
            coin: coin,
            amount: amount,
            callback_url: CALLBACK_URL
        });

        const depositAddress = response.data.address; // TTPay returns deposit address
        deals[orderId] = { coin, amount, item, depositAddress, status: 'Pending' };

        res.json({ orderId, depositAddress, status: 'Pending' });
    } catch (err) {
        console.error(err.response?.data || err.message);
        res.status(500).json({ error: 'Failed to create order' });
    }
});

// --- TTPay Callback Endpoint ---
const ALLOWED_IPS = ['45.76.123.10','45.76.123.11']; // Replace with TTPay official IPs

app.post('/ttpay/callback', (req, res) => {
    const requestIP = req.ip.replace('::ffff:', '');
    if (!ALLOWED_IPS.includes(requestIP)) return res.status(403).send('Forbidden');

    try {
        const encryptedData = req.body; // Assuming TTPay sends {iv, data}
        const order = decryptCallback(encryptedData);

        if (deals[order.order_id]) {
            deals[order.order_id].status = 'Funds Received';
            console.log('Funds received for deal:', order.order_id);
        }
        res.send('success');
    } catch (err) {
        console.error('Failed to process callback:', err.message);
        res.status(500).send('error');
    }
});

// --- Release Funds Endpoint ---
app.post('/release_funds', async (req, res) => {
    const { orderId, sellerAddress } = req.body;
    if (!orderId || !sellerAddress) return res.status(400).json({ error: 'Missing parameters' });

    if (!deals[orderId]) return res.status(404).json({ error: 'Deal not found' });

    try {
        const deal = deals[orderId];
        const response = await axios.post('https://api.ttpay.io/release_funds', {
            appid: APP_KEY,
            order_id: orderId,
            to_address: sellerAddress
        });
        deal.status = 'Funds Released';
        res.json({ success: true, transaction: response.data });
    } catch (err) {
        console.error(err.response?.data || err.message);
        res.status(500).json({ error: 'Failed to release funds' });
    }
});

// --- Check Deal Status Endpoint ---
app.get('/check_status/:orderId', (req, res) => {
    const deal = deals[req.params.orderId];
    if (!deal) return res.status(404).json({ error: 'Deal not found' });
    res.json({ status: deal.status, coin: deal.coin, amount: deal.amount, depositAddress: deal.depositAddress });
});

app.listen(3000, () => console.log('Serinemm backend running on port 3000'));
