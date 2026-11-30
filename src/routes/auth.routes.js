import { bindIdParams } from '../utils/ids.js';
import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { authLimiter } from '../middleware/rateLimit.js';
import { uploadSingle } from '../middleware/upload.js';
import {
  loginSchema,
  signupSchema,
  refreshTokenSchema,
  changePasswordSchema,
  updateMyProfileSchema,
  residentSendOtpSchema,
  residentVerifyOtpSchema,
  residentLoginSchema,
} from '../validators/index.js';
import * as authController from '../controllers/auth.controller.js';

const router = bindIdParams(Router());

// Unified login — auto-detects platform vs tenant account (web portal).
router.post('/login', authLimiter, validate(loginSchema), authController.login);
// Public tenant self-service signup
router.post('/signup', authLimiter, validate(signupSchema), authController.signup);
// Legacy scoped endpoints kept for the mobile apps / backward compatibility.
router.post('/platform/login', authLimiter, validate(loginSchema), authController.platformLogin);
router.post('/tenant/login', authLimiter, validate(loginSchema), authController.tenantLogin);
router.post('/resident/send-otp', authLimiter, validate(residentSendOtpSchema), authController.residentSendOtp);
router.post('/resident/verify-otp', authLimiter, validate(residentVerifyOtpSchema), authController.residentVerifyOtp);
router.post('/resident/login', authLimiter, validate(residentLoginSchema), authController.residentLoginPassword);
router.post('/resident/set-password', authenticate, authController.residentSetPassword);
router.post('/refresh', validate(refreshTokenSchema), authController.refreshToken);
router.post('/logout', authController.logout);
router.get('/profile', authenticate, authController.getProfile);
// Own profile: every signed-in user type (employee, tenant user, resident).
router.get('/me', authenticate, authController.getMe);
router.put('/me', authenticate, validate(updateMyProfileSchema), authController.updateMe);
router.post('/me/avatar', authenticate, uploadSingle('file'), authController.uploadMyAvatar);
router.delete('/me/avatar', authenticate, authController.removeMyAvatar);
router.post('/change-password', authenticate, validate(changePasswordSchema), authController.changePassword);

export default router;
