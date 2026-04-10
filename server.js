import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
const PORT = 3001;

// Supabase client
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('Missing SUPABASE_URL or SUPABASE_KEY in .env file');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

// Middleware
app.use(cors());
app.use(express.json());

// Multer for file uploads
const upload = multer({ 
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB limit
});

// Auth middleware
function verifyAdmin(req, res, next) {
  const adminKey = req.headers['x-admin-key'];
  const adminPassword = process.env.ADMIN_PASSWORD;

  if (!adminPassword) {
    return res.status(500).json({ success: false, error: 'ADMIN_PASSWORD not configured' });
  }

  if (!adminKey || adminKey !== adminPassword) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Invalid or missing admin key' });
  }

  next();
}

// GET /api/get-images - Fetch all images or filter by category
app.get('/api/get-images', async (req, res) => {
  try {
    const { category } = req.query; // Get category from query params
    
    let query = supabase
      .from('images')
      .select('*')
      .order('created_at', { ascending: false });
    
    // Filter by category if provided
    if (category) {
      query = query.eq('category', category);
    }

    const { data, error } = await query;

    if (error) {
      console.error('Database error:', error);
      return res.status(500).json({ success: false, error: error.message });
    }

    res.json({ success: true, images: data || [] });
  } catch (error) {
    console.error('Get images error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// POST /api/upload-image - Upload image (requires auth)
app.post('/api/upload-image', verifyAdmin, upload.single('image'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No image file provided' });
    }

    const file = req.file;
    const category = req.body.category; // Get category from form data
    const title = req.body.title; // Get title from form data
    const price = req.body.price; // Get price from form data
    const timestamp = Date.now();
    const uniqueFilename = `${timestamp}-${file.originalname}`;

    console.log('Upload request - category:', category, 'title:', title, 'price:', price); // Debug log

    // Upload to Supabase Storage
    const { data: uploadData, error: uploadError } = await supabase.storage
      .from('sliding-groups-website-images')
      .upload(uniqueFilename, file.buffer, {
        contentType: file.mimetype,
        cacheControl: '3600',
        upsert: false,
      });

    if (uploadError) {
      console.error('Upload error:', uploadError);
      return res.status(500).json({ success: false, error: uploadError.message });
    }

    // Get public URL
    const { data: urlData } = supabase.storage
      .from('sliding-groups-website-images')
      .getPublicUrl(uniqueFilename);

    const imageUrl = urlData.publicUrl;

    // Save to database with category, title, and price
    const insertData = { 
      url: imageUrl, 
      filename: uniqueFilename,
      category: category || 'gallery',
      title: title || null,
      price: price ? parseFloat(price) : null
    };

    console.log('Inserting to database:', insertData); // Debug log

    const { data: dbData, error: dbError } = await supabase
      .from('images')
      .insert([insertData])
      .select()
      .single();

    if (dbError) {
      console.error('Database error:', dbError);
      await supabase.storage.from('sliding-groups-website-images').remove([uniqueFilename]);
      return res.status(500).json({ success: false, error: dbError.message });
    }

    res.json({ 
      success: true, 
      url: imageUrl, 
      id: dbData.id, 
      category: dbData.category,
      title: dbData.title,
      price: dbData.price
    });
  } catch (error) {
    console.error('Upload handler error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// DELETE /api/delete-image - Delete image (requires auth)
app.delete('/api/delete-image', verifyAdmin, async (req, res) => {
  try {
    const { imageId, url } = req.body;

    if (!imageId) {
      return res.status(400).json({ success: false, error: 'Missing imageId' });
    }

    // Get image record
    const { data: imageData, error: fetchError } = await supabase
      .from('images')
      .select('*')
      .eq('id', imageId)
      .single();

    if (fetchError || !imageData) {
      return res.status(404).json({ success: false, error: 'Image not found' });
    }

    // Extract filename
    let filename = imageData.filename;
    if (!filename && url) {
      const urlParts = url.split('/');
      filename = urlParts[urlParts.length - 1];
    }

    // Delete from storage
    if (filename) {
      const { error: storageError } = await supabase.storage
        .from('sliding-groups-website-images')
        .remove([filename]);

      if (storageError) {
        console.error('Storage delete error:', storageError);
      }
    }

    // Delete from database
    const { error: dbError } = await supabase
      .from('images')
      .delete()
      .eq('id', imageId);

    if (dbError) {
      return res.status(500).json({ success: false, error: dbError.message });
    }

    res.json({ success: true, message: 'Image deleted successfully' });
  } catch (error) {
    console.error('Delete handler error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.listen(PORT, () => {
  console.log(`\n🚀 API Server running at http://localhost:${PORT}`);
  console.log(`\nAvailable endpoints:`);
  console.log(`  GET    http://localhost:${PORT}/api/get-images`);
  console.log(`  POST   http://localhost:${PORT}/api/upload-image`);
  console.log(`  DELETE http://localhost:${PORT}/api/delete-image`);
  console.log(`\nMake sure your Vite dev server is running on port 5173`);
  console.log(`and VITE_API_URL=http://localhost:${PORT} is set in .env\n`);
});
