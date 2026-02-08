function errorHandler(err, req, res, next) {
    console.error('Error:', err.message);

    let statusCode = 500;
    let message = err.message || 'Internal server error';

    if (message.includes('not found')) {
        statusCode = 404;
    } else if (message.includes('Insufficient balance')) {
        statusCode = 400;
    } else if (message.includes('required') || message.includes('must be')) {
        statusCode = 400;
    } else if (message.includes('already exists')) {
        statusCode = 409;
    }

    res.status(statusCode).json({
        success: false,
        error: message
    });
}

module.exports = errorHandler;
