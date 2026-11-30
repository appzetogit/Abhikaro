// Self-check for fixLocalUploadUrls. Usage (from backend/): node scripts/tests/local-upload-url-fix.js
import assert from 'assert';
import { fixLocalUploadUrls } from '../../shared/utils/cloudinaryService.js';

const P = 'https://api.foods.abhikaro.in';
const body = {
  profileImage: 'http://localhost:5001/uploads/restaurant/profile/a.jpg',
  onboarding: { step3: { pan: { image: { url: 'http://10.0.2.2:5001/uploads/restaurant/pan/b.jpg' } } } },
  images: ['http://192.168.1.7:5000/uploads/x.png', 'https://api.foods.abhikaro.in/uploads/y.png', '/uploads/z.png'],
  other: 'http://localhost:5001/api/not-an-upload',
  n: 5,
};
fixLocalUploadUrls(body, P);
assert.equal(body.profileImage, `${P}/uploads/restaurant/profile/a.jpg`);
assert.equal(body.onboarding.step3.pan.image.url, `${P}/uploads/restaurant/pan/b.jpg`);
assert.deepEqual(body.images, [`${P}/uploads/x.png`, `${P}/uploads/y.png`, '/uploads/z.png']);
assert.equal(body.other, 'http://localhost:5001/api/not-an-upload');
assert.equal(body.n, 5);
// No public origin configured → stored relative (clients absolutize /uploads/ paths)
assert.equal(fixLocalUploadUrls('http://127.0.0.1:5001/uploads/q.jpg', ''), '/uploads/q.jpg');
console.log('local-upload-url-fix: OK');
